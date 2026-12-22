import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { isStepCount, jsonSchema, streamText, tool, type ModelMessage, type ToolSet } from 'ai';
import type { Ctx } from '../ctx.js';
import { issueAgentToken, revokeToken } from '../services/auth.js';
import { viewCart } from '../services/cart.js';
import { asksForUsual, getUsual } from '../services/usual.js';
import { replyLanguage } from './language.js';
import { replies } from './replies.js';
import { costUsd } from './prices.js';
import { SYSTEM_PROMPT } from './prompt.js';
import { TextGate } from './guard.js';
import { extractAllergens, extractLimit, liftsLimit } from './stated.js';
import { isClearYes } from './yes.js';
import { addMessage, persist, pendingUsable, recentMessages, track, type Conv, type Pending, type ToolTrace } from './store.js';

/** Events of POST /api/chat, exactly as in ARCHITECTURE.md. */
export type ChatEvent =
  | { type: 'start'; conversation_id: string }
  | { type: 'text'; delta: string }
  | { type: 'tool_start'; id: string; name: string; args: unknown }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; summary: string; duration_ms: number }
  | { type: 'cart'; cart: unknown }
  | { type: 'preview'; preview: unknown }
  | { type: 'order'; order: unknown }
  | { type: 'done'; usage: { input_tokens: number; output_tokens: number; cost_usd: number | null; tool_calls: number; latency_ms: number } }
  | { type: 'error'; code: string; message: string };

const WINDOW = 12;
const NEW_CART_WORDS = /\b(new cart|start over|start fresh|replace (?:it|the cart|my cart)|switch (?:to|restaurant)|clear (?:my |the )?cart|naya cart|badal)\b/i;

const SWAP_WORDS = /\b(swap|switch|replace|exchange|instead|rather|change|badal\w*|ki jagah|ke badle)\b/i;

/** Removes confirmation ids from anything the model, the client or a log could see. */
export function stripIds<T>(v: T): T {
  if (Array.isArray(v)) return v.map(stripIds) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (k !== 'confirmation_id') out[k] = stripIds(x);
    return out as T;
  }
  return v;
}

function summarize(name: string, ok: boolean, d: any): string {
  if (!ok) return `${d?.error?.code ?? 'ERROR'}: ${d?.error?.message ?? 'The action failed.'}`.slice(0, 220);
  switch (name) {
    case 'search_restaurants': return d.count > 0 ? `Searched ${d.city}: ${d.count} restaurant${d.count === 1 ? '' : 's'} with safe matches.` : `Searched ${d.city}: no safe match.`;
    case 'get_menu': return `Opened the menu of ${d.restaurant?.name}: ${(d.dishes ?? []).filter((x: any) => x.allowed).length} dishes available to you.`;
    case 'add_to_cart': return d.items?.length ? `Cart now has ${d.item_count} item${d.item_count === 1 ? '' : 's'} from ${d.restaurant?.name}, total ₹${d.total}.` : 'Cart is now empty.';
    case 'view_cart': return d.items?.length ? `Cart: ${d.item_count} item${d.item_count === 1 ? '' : 's'}, total ₹${d.total}.` : 'Cart is empty.';
    case 'preview_order': return `Prepared an order summary: ₹${d.total}, about ${d.eta_minutes} min. Waiting for your yes.`;
    case 'place_order': return d.status === 'placed' ? `Order ${d.order?.id} placed, total ₹${d.order?.total}.` : d.status === 'needs_second_confirmation' ? `Total ₹${d.total} is above the limit for one confirmation. Asking again.` : 'Order not placed.';
    case 'track_order': return `Order ${d.id} is ${d.status}.`;
    case 'cancel_order': return `Order ${d.id} cancelled.`;
    default: return 'Done.';
  }
}

interface McpOut { ok: boolean; data: any }

export interface TurnInput {
  ctx: Ctx;
  conv: Conv;
  message: string;
  loopbackUrl: string;
  emit(e: ChatEvent): void;
  signal: AbortSignal;
}

/**
 * Runs one chat turn. The caller has already checked limits and holds the conversation lock.
 * Safety lives here and in the services, never in the prompt: the model has no place_order tool.
 * Code places the order, and only after a clear yes to a preview from an earlier turn.
 */
export async function runTurn(t: TurnInput): Promise<void> {
  const { ctx, conv, emit } = t;
  const started = Date.now();
  const userId = conv.user_id;
  track(conv);

  // ---- state for this turn ----
  const lim = extractLimit(t.message);
  if (lim !== null) conv.max_total = lim;
  else if (liftsLimit(t.message)) conv.max_total = null;
  const extra = extractAllergens(t.message);
  if (extra.length) conv.avoid = [...new Set([...conv.avoid, ...extra])];
  conv.turn += 1;
  const turn = conv.turn;
  const yes = isClearYes(t.message);
  // A preview survives only a clear yes. Anything else, even a question, makes the user confirm again from a fresh preview.
  if (!yes && conv.pending) conv.pending = null;
  await addMessage(ctx, conv.id, { role: 'user', content: t.message });
  await persist(ctx, conv);

  const traces: ToolTrace[] = [];
  const sideEvents = new Map<string, ChatEvent[]>();
  const text: string[] = [];
  let placed = false;
  /** A tool returned one of the user's real orders, so talking about its status is truthful. */
  let sawOrder = false;
  let toolCalls = 0;
  let inTok = 0;
  let outTok = 0;
  let failed = false;

  const gate = new TextGate(() => placed || sawOrder);
  const sendText = (s: string) => { if (s) { text.push(s); emit({ type: 'text', delta: s }); } };

  const token = await issueAgentToken(ctx, userId, 10 * 60_000);
  const mcp = new Client({ name: 'genie', version: '1.0.0' });
  try {
    await mcp.connect(new StreamableHTTPClientTransport(new URL(t.loopbackUrl), { authProvider: { token: async () => token.token } }));

    const call = async (name: string, args: Record<string, unknown>): Promise<McpOut> => {
      const r: any = await mcp.callTool({ name, arguments: args });
      const raw = (r.content ?? []).map((c: any) => c.text ?? '').join('\n');
      let data: any = r.structuredContent;
      if (!data) { try { data = JSON.parse(raw); } catch { data = { error: { code: 'ERROR', message: raw.slice(0, 200) } }; } }
      return { ok: !r.isError, data };
    };

    const listed = (await mcp.listTools()).tools;
    const spec = new Map(listed.map((x) => [x.name, x]));
    const side = (id: string, e: ChatEvent) => { const l = sideEvents.get(id) ?? []; l.push(e); sideEvents.set(id, l); };
    const empty = jsonSchema({ type: 'object', properties: {}, additionalProperties: false });
    const history = await recentMessages(ctx, conv.id, WINDOW);
    // A plain yes also counts when Genie's last reply hit "your cart is from another restaurant" and asked.
    const lastReply = history.findLast((m) => m.role === 'assistant');
    const askedToSwitch = lastReply?.tools?.some((x) => !x.ok && x.summary.startsWith('DIFFERENT_RESTAURANT')) ?? false;
    const allowNewCart = NEW_CART_WORDS.test(t.message) || (yes && askedToSwitch);

    const wantsSwap = SWAP_WORDS.test(t.message);

    const wrap = (name: string, run: (args: any, id: string) => Promise<{ ok: boolean; data: any }>) => async (args: any, opts: { toolCallId: string }) => {
      const r = await run(args ?? {}, opts.toolCallId);
      const clean = stripIds(r.data);
      traces.push({ id: opts.toolCallId, name, args: name === 'place_order' || name === 'preview_order' ? {} : stripIds(args ?? {}), ok: r.ok, summary: summarize(name, r.ok, clean), duration_ms: 0 });
      return clean;
    };

    const tools: ToolSet = {};
    const def = (name: string, description: string | undefined, schema: any, run: (a: any, id: string) => Promise<McpOut>) => {
      tools[name] = tool({ description, inputSchema: schema, execute: wrap(name, run) as any });
    };
    const mcpSchema = (name: string) => jsonSchema(spec.get(name)!.inputSchema as any);

    def('search_restaurants', spec.get('search_restaurants')?.description, mcpSchema('search_restaurants'), async (a) => {
      const avoid = [...new Set([...(a.avoid_allergens ?? []), ...conv.avoid])];
      return call('search_restaurants', { ...a, ...(avoid.length ? { avoid_allergens: avoid } : {}) });
    });
    def('get_menu', spec.get('get_menu')?.description, mcpSchema('get_menu'), (a) => call('get_menu', a));
    def('add_to_cart', spec.get('add_to_cart')?.description, mcpSchema('add_to_cart'), async (a, id) => {
      const avoid = [...new Set([...(a.avoid_allergens ?? []), ...conv.avoid])];
      const args = { ...a, ...(avoid.length ? { avoid_allergens: avoid } : {}) };
      if (!allowNewCart) delete args.replace_cart; // switching restaurants needs the user's own words
      if (!wantsSwap) delete args.replace_dish_id; // and so does taking a dish away
      const r = await call('add_to_cart', args);
      if (r.ok) side(id, { type: 'cart', cart: r.data });
      else if (r.data?.error?.code === 'DIFFERENT_RESTAURANT') r.data.error.message += ' Ask the user whether to start a new cart; only they can say so.';
      return r;
    });
    def('view_cart', spec.get('view_cart')?.description, empty, () => call('view_cart', {}));
    def('track_order', spec.get('track_order')?.description, mcpSchema('track_order'), async (a) => {
      const r = await call('track_order', a);
      if (r.ok) sawOrder = true;
      return r;
    });
    def('cancel_order', `${spec.get('cancel_order')?.description ?? ''} Only cancel when the user asked to.`, mcpSchema('cancel_order'), async (a, id) => {
      const r = await call('cancel_order', a);
      if (r.ok) side(id, { type: 'order', order: r.data });
      return r;
    });

    const setPending = async (data: any, step: 1 | 2): Promise<Pending> => {
      const { confirmation_id, message: _guidance, ...preview } = data;
      const p: Pending = { confirmation_id, step, turn, expires_at: Date.parse(data.expires_at), total: data.total, preview };
      conv.pending = p;
      await persist(ctx, conv);
      return p;
    };

    def('preview_order',
      'Re-checks everything and prepares the order summary for the user. Pass max_total only when the user stated a limit for the order in rupees. Nothing is ordered. Show the summary and ask the user to confirm.',
      mcpSchema('preview_order'), async (a, id) => {
        // The lower of the limit read from the user's words and the one the model understood.
        const limits = [conv.max_total, a.max_total].filter((n): n is number => typeof n === 'number' && n > 0);
        const r = await call('preview_order', limits.length ? { max_total: Math.min(...limits) } : {});
        if (r.ok) {
          const p = await setPending(r.data, 1);
          side(id, { type: 'preview', preview: p.preview });
          return { ok: true, data: { ...p.preview, note: 'Nothing is ordered yet. Show this summary and ask the user for a clear yes.' } };
        }
        conv.pending = null;
        await persist(ctx, conv);
        return r;
      });

    // The model never gets a place_order tool. A clear yes to a preview from an earlier message is acted on here,
    // by code, through the same MCP tool every other client uses. It is instant and works even when the model is busy.
    const language = replyLanguage(history.filter((m) => m.role === 'user').map((m) => m.content));
    const direct = async (name: string, run: (id: string) => Promise<McpOut>): Promise<McpOut> => {
      const id = `${name}_${turn}_${toolCalls}`;
      const began = Date.now();
      toolCalls += 1;
      emit({ type: 'tool_start', id, name, args: {} });
      const r = await run(id);
      const trace: ToolTrace = { id, name, args: {}, ok: r.ok, summary: summarize(name, r.ok, stripIds(r.data)), duration_ms: Date.now() - began };
      traces.push(trace);
      emit({ type: 'tool_end', id, name, ok: trace.ok, summary: trace.summary, duration_ms: trace.duration_ms });
      for (const e of sideEvents.get(id) ?? []) emit(e);
      return r;
    };
    const finish = (reply: string) => {
      sendText(reply);
      emit({ type: 'done', usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0, tool_calls: toolCalls, latency_ms: Date.now() - started } });
    };
    const problem = (d: any) => String(d?.error?.message ?? 'Something went wrong.').split(/(?<=[.!?])\s/)[0]!;

    const confirmed = yes ? pendingUsable(conv, ctx.now()) : null;
    if (confirmed) {
      const r = await direct('place_order', async (id) => {
        const out = await call('place_order', { confirmation_id: confirmed.confirmation_id });
        if (!out.ok) {
          conv.pending = null;
        } else if (out.data.status === 'placed') {
          placed = true;
          conv.pending = null;
          conv.max_total = null;
          conv.avoid = [];
          side(id, { type: 'order', order: out.data.order });
          side(id, { type: 'cart', cart: await viewCart(ctx, userId) });
        } else {
          const p2 = await setPending({ ...out.data.preview, confirmation_id: out.data.confirmation_id }, 2);
          side(id, { type: 'preview', preview: p2.preview });
        }
        await persist(ctx, conv);
        return out;
      });
      finish(!r.ok ? replies.failed(language, problem(r.data)) : r.data.status === 'placed' ? replies.placed(language, r.data.order) : replies.confirmAgain(language, r.data.total));
      return;
    }
    const previewNow = () => direct('preview_order', async (id) => {
      const out = await call('preview_order', conv.max_total ? { max_total: conv.max_total } : {});
      if (out.ok) side(id, { type: 'preview', preview: (await setPending(out.data, 1)).preview });
      return out;
    });
    // The "Check order" button in the web app sends exactly this.
    if (/^check my order[.!]?$/i.test(t.message.trim()) && (await viewCart(ctx, userId)).items.length) {
      const r = await previewNow();
      finish(r.ok ? replies.preview(language, r.data) : replies.failed(language, problem(r.data)));
      return;
    }

    // "My usual" needs no model either: the dishes come from the user's own stored orders, checked against today's rules.
    const usual = await getUsual(ctx, userId);
    if (asksForUsual(t.message)) {
      if (!usual) { finish(replies.noUsual(language)); return; }
      if (!usual.items.length) { finish(replies.usualBlocked(language, usual.restaurant.name, usual.blocked)); return; }
      const has = (await viewCart(ctx, userId)).items;
      const same = has.every((i) => usual.items.some((u) => u.dish_id === i.dish_id));
      if (!same) { finish(replies.usualCartBusy(language, usual.restaurant.name)); return; }
      for (const item of usual.items) {
        const r = await direct('add_to_cart', async (id) => {
          const out = await call('add_to_cart', { dish_id: item.dish_id, quantity: item.quantity, mode: 'set', ...(conv.avoid.length ? { avoid_allergens: conv.avoid } : {}) });
          if (out.ok) side(id, { type: 'cart', cart: out.data });
          return out;
        });
        if (!r.ok) { finish(replies.failed(language, problem(r.data))); return; }
      }
      const r = await previewNow();
      finish(r.ok ? replies.preview(language, r.data) + replies.leftOut(language, usual.blocked) : replies.failed(language, problem(r.data)));
      return;
    }

    // ---- messages ----
    const messages: ModelMessage[] = history.map((m) => ({ role: m.role, content: m.content || '(no text)' }));
    const cart = await viewCart(ctx, userId);
    const context = [
      'Current state (from the server):',
      `Reply language: ${language === 'hinglish' ? 'Hinglish (Hindi in Latin script)' : 'English only'}.`,
      cart.items.length
        ? `Cart from ${cart.restaurant?.name} (${cart.restaurant?.id}): ${cart.items.map((i) => `${i.quantity} x ${i.name} (${i.dish_id}, ₹${i.unit_price})`).join('; ')}. Total ₹${cart.total}, ETA ${cart.eta_minutes} min.`
        : 'Cart is empty.',
      conv.max_total ? `The user stated a price limit of ₹${conv.max_total}; it is applied to previews automatically.` : 'No price limit stated.',
      conv.avoid.length ? `Extra allergens to avoid for this order: ${conv.avoid.join(', ')} (applied automatically).` : '',
      wantsSwap && cart.items.length ? 'The user wants to swap a dish. Find the new one, then call add_to_cart once with replace_dish_id set to the dish it replaces.' : '',
      usual?.items.length
        ? `The user's usual order: ${usual.items.map((i) => `${i.quantity} x ${i.name} (${i.dish_id})`).join('; ')} from ${usual.restaurant.name} (${usual.restaurant.id}), ordered ${usual.times} times. Use it only when they ask for their usual or the same as before.`
        : 'No usual order is known. If the user asks for their usual, say so and ask what they would like.',
      'No order can be placed in this turn. If the user wants to order, add to the cart, call preview_order and ask for a clear yes.',
    ].filter(Boolean).join('\n');

    const modelId = (ctx.model as { modelId?: string } | undefined)?.modelId ?? ctx.config.geminiModel;
    const result = streamText({
      model: ctx.model!,
      system: `${SYSTEM_PROMPT}\n\n${context}`,
      messages,
      tools,
      stopWhen: isStepCount(ctx.config.agentMaxSteps),
      abortSignal: t.signal,
      maxRetries: 0, // the model wrapper already waits, retries and switches models
      onError: () => undefined,
    });

    const startedAt = new Map<string, number>();
    for await (const part of result.fullStream as AsyncIterable<any>) {
      switch (part.type) {
        case 'text-delta': sendText(gate.push(part.text ?? part.delta ?? '')); break;
        case 'text-end': sendText(gate.flush()); break;
        case 'tool-call': {
          sendText(gate.flush());
          toolCalls += 1;
          startedAt.set(part.toolCallId, Date.now());
          const hidden = part.toolName === 'place_order' || part.toolName === 'preview_order';
          emit({ type: 'tool_start', id: part.toolCallId, name: part.toolName, args: hidden ? {} : stripIds(part.input ?? {}) });
          break;
        }
        case 'tool-result':
        case 'tool-error': {
          const id = part.toolCallId as string;
          const dur = Date.now() - (startedAt.get(id) ?? Date.now());
          let tr = traces.find((x) => x.id === id);
          if (!tr) {
            // the SDK refused the call (unknown tool, bad input): record it as a failed step
            tr = { id, name: part.toolName, args: {}, ok: false, summary: 'That action is not available right now.', duration_ms: dur };
            traces.push(tr);
          }
          tr.duration_ms = dur;
          emit({ type: 'tool_end', id, name: tr.name, ok: tr.ok, summary: tr.summary, duration_ms: dur });
          for (const e of sideEvents.get(id) ?? []) emit(e);
          sideEvents.delete(id);
          break;
        }
        case 'finish': {
          inTok = part.totalUsage?.inputTokens ?? 0;
          outTok = part.totalUsage?.outputTokens ?? 0;
          break;
        }
        case 'error': failed = true; console.error('genie model error:', part.error instanceof Error ? part.error.message : 'unknown'); break;
        default: break;
      }
    }
    sendText(gate.flush());
    if (t.signal.aborted) return;
    if (failed) {
      emit({ type: 'error', code: 'AGENT_ERROR', message: 'Genie could not answer just now. Please try again.' });
      return;
    }
    emit({ type: 'done', usage: { input_tokens: inTok, output_tokens: outTok, cost_usd: costUsd(modelId, inTok, outTok, ctx.now()), tool_calls: toolCalls, latency_ms: Date.now() - started } });
  } catch (e) {
    if (!t.signal.aborted) {
      console.error('genie turn error:', e instanceof Error ? e.message : 'unknown');
      emit({ type: 'error', code: 'AGENT_ERROR', message: 'Genie could not answer just now. Please try again.' });
    }
  } finally {
    // A preview the user may never have seen must not be confirmable by their next yes.
    if (t.signal.aborted && conv.pending?.turn === turn) conv.pending = null;
    try { await addMessage(ctx, conv.id, { role: 'assistant', content: text.join(''), ...(traces.length ? { tools: traces } : {}) }); } catch { /* conversation removed */ }
    try { await persist(ctx, conv); } catch { /* ignore */ }
    try { await mcp.close(); } catch { /* ignore */ }
    try { await revokeToken(ctx, token.id, userId); } catch { /* ignore */ }
  }
}
