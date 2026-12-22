import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, boot, newUser, type TestApp } from './helpers.js';
import { scriptedModel, type Script, type Step } from './mockmodel.js';
import { pick, plain } from './data.js';

const shared = scriptedModel([]);
let app: TestApp;
const extra: TestApp[] = [];
beforeAll(async () => { app = await boot({ chatPerUserPerMin: 1000, chatDailyLimit: 1_000_000 }, undefined, shared.model); });
afterAll(async () => { await app.stop(); await Promise.all(extra.splice(0).map((a) => a.stop())); });

/** Most tests share one booted app (booting PGlite is the slow part) and a fresh user each. A test that needs different config boots its own. */
async function setup(script: Script, config: Record<string, unknown> = {}, profile: Record<string, unknown> = {}, modelId?: string) {
  let a = app;
  let m = shared.use(script);
  if (Object.keys(config).length || modelId) {
    m = scriptedModel(script, modelId);
    a = await boot({ chatPerUserPerMin: 1000, chatDailyLimit: 1_000_000, ...config } as never, undefined, m.model);
    extra.push(a);
  }
  const token = await newUser(a.base, { diet: 'nonveg', city: 'Delhi', ...profile });
  return { app: a, token, m };
}

interface Ev { type: string; [k: string]: any }
async function chat(app: TestApp, token: string, message: string, conversation_id?: string, signal?: AbortSignal) {
  const res = await fetch(`${app.base}/api/chat`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ message, ...(conversation_id ? { conversation_id } : {}) }), ...(signal ? { signal } : {}),
  });
  if (res.headers.get('content-type')?.includes('text/event-stream')) {
    const text = await res.text();
    const events = text.split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)) as Ev);
    return { status: res.status, events, raw: text, conv: events.find((e) => e.type === 'start')?.conversation_id as string };
  }
  const json = await res.json().catch(() => undefined) as any;
  return { status: res.status, events: [] as Ev[], raw: JSON.stringify(json), json, conv: undefined as unknown as string };
}
const types = (r: { events: Ev[] }) => r.events.map((e) => e.type);
const said = (r: { events: Ev[] }) => r.events.filter((e) => e.type === 'text').map((e) => e.delta).join('');
const orders = async (app: TestApp, t: string) => (await api(app.base, 'GET', '/api/orders', { token: t })).json.orders as any[];

/** Step 1 adds the dish and previews; step 2 asks. Later turns replay what `rest` says. */
const addAndPreview = (dishId: string, qty = 1) => ({ call }: { call: number; prompt: unknown; tools: string[] }): Step =>
  call === 0 ? { calls: [{ name: 'add_to_cart', args: { dish_id: dishId, quantity: qty } }] }
    : call === 1 ? { calls: [{ name: 'preview_order' }] }
      : { text: 'Here is the summary. Shall I place it?' };

describe('availability', () => {
  it('answers 503 AGENT_NOT_CONFIGURED before streaming when there is no model, and the rest still works', async () => {
    const bare = await boot({ geminiApiKey: undefined });
    extra.push(bare);
    const t = await newUser(bare.base, { diet: 'veg', city: 'Delhi' });
    const r = await chat(bare, t, 'hello');
    expect(r.status).toBe(503);
    expect(r.json.error.code).toBe('AGENT_NOT_CONFIGURED');
    expect((await api(bare.base, 'GET', '/api/cart', { token: t })).status).toBe(200);
  });

  it('needs a session, a message, and a short enough message', async () => {
    const { app, token } = await setup({ text: 'hi' });
    expect((await api(app.base, 'POST', '/api/chat', { body: { message: 'hi' } })).status).toBe(401);
    expect((await chat(app, token, '   ')).status).toBe(400);
    expect((await chat(app, token, 'x'.repeat(2001))).status).toBe(400);
  });
});

describe('events', () => {
  it('streams start, tool trace, cart, preview, text and done in this exact order', async () => {
    const d = plain('Delhi');
    const { app, token } = await setup(addAndPreview(d.id));
    const r = await chat(app, token, 'get me something');
    expect(types(r).filter((t) => t !== 'text')).toEqual(['start', 'tool_start', 'tool_end', 'cart', 'tool_start', 'tool_end', 'preview', 'done']);
    expect(types(r).at(-1)).toBe('done');
    const [first, , , second] = r.events.slice(1);
    expect(first).toMatchObject({ type: 'tool_start', name: 'add_to_cart', args: { dish_id: d.id } });
    expect(second).toMatchObject({ type: 'tool_start', name: 'preview_order', args: {} });
    const end = r.events.find((e) => e.type === 'tool_end')!;
    expect(end).toMatchObject({ name: 'add_to_cart', ok: true });
    expect(end.summary).toMatch(/Cart now has 1 item/);
    expect(typeof end.duration_ms).toBe('number');
    const cart = r.events.find((e) => e.type === 'cart')!.cart;
    expect(cart.items[0].dish_id).toBe(d.id);
    const preview = r.events.find((e) => e.type === 'preview')!.preview;
    expect(preview).toMatchObject({ step: 1, total: d.price, restaurant: { id: d.restaurant_id } });
    expect(preview.items[0]).toMatchObject({ dish_id: d.id, veg_type: 'veg' });
    expect(preview.confirmation_id).toBeUndefined();
    expect(said(r)).toBe('Here is the summary. Shall I place it?');
    const done = r.events.at(-1)!;
    expect(done.usage).toMatchObject({ input_tokens: 300, output_tokens: 60, tool_calls: 2 });
    expect(done.usage.cost_usd).toBeCloseTo((300 * 0.75 + 60 * 3.75) / 1e6, 6);
    expect(done.usage.latency_ms).toBeGreaterThanOrEqual(0);
  });

  it('cost is null for a model that is not in the price table', async () => {
    const { app, token } = await setup({ text: 'hello' }, {}, {}, 'some-other-model');
    const r = await chat(app, token, 'hi');
    expect(r.events.at(-1)!.usage.cost_usd).toBeNull();
  });

  it('a model failure ends with one error event and never leaks details', async () => {
    const { app, token } = await setup(() => { throw new Error('secret provider detail'); });
    const r = await chat(app, token, 'hi');
    expect(r.events.at(-1)).toMatchObject({ type: 'error', code: 'AGENT_ERROR' });
    expect(r.raw).not.toMatch(/secret provider/);
    expect(types(r)).not.toContain('done');
  });
});

describe('the confirmation gate', () => {
  it('does not offer place_order on the first turn, even to a model that tries it at every step', async () => {
    const d = plain('Delhi');
    const { app, token, m } = await setup(({ call }) => call === 0 ? { calls: [{ name: 'add_to_cart', args: { dish_id: d.id } }] } : { calls: [{ name: 'place_order' }] });
    const r = await chat(app, token, 'order it');
    expect(await orders(app, token)).toHaveLength(0);
    expect(m.seen.every((s) => !s.tools.includes('place_order'))).toBe(true);
    const placeEnds = r.events.filter((e) => e.type === 'tool_end' && e.name === 'place_order');
    expect(placeEnds.length).toBeGreaterThan(0);
    expect(placeEnds.every((e) => e.ok === false)).toBe(true);
  });

  it('a preview and a yes in the SAME message cannot place: only an earlier preview counts', async () => {
    const d = plain('Delhi');
    const { app, token } = await setup(({ call, tools }) => call === 0 ? { calls: [{ name: 'add_to_cart', args: { dish_id: d.id } }] } : call === 1 ? { calls: [{ name: 'preview_order' }] } : tools.includes('place_order') ? { calls: [{ name: 'place_order' }] } : { text: 'Please confirm.' });
    await chat(app, token, 'yes');
    expect(await orders(app, token)).toHaveLength(0);
  });

  it('places after a clear yes in the next turn, with the id supplied by code', async () => {
    const d = plain('Delhi');
    let turn2 = false;
    const { app, token, m } = await setup(({ call, tools }) => {
      if (!turn2) return addAndPreview(d.id)({ call, prompt: null, tools });
      return tools.includes('place_order') && call === 3 ? { calls: [{ name: 'place_order', args: { confirmation_id: 'cnf_forged' } }] } : { text: tools.includes('place_order') ? 'Your order has been placed.' : 'ok' };
    });
    const first = await chat(app, token, 'get me something');
    turn2 = true;
    const second = await chat(app, token, 'yes, place the order', first.conv);
    const os = await orders(app, token);
    expect(os).toHaveLength(1);
    expect(os[0].items[0].dish_id).toBe(d.id);
    expect(types(second).filter((t) => t !== 'text')).toEqual(['start', 'tool_start', 'tool_end', 'order', 'cart', 'done']);
    expect(second.events.find((e) => e.type === 'order')!.order.status).toBe('PLACED');
    expect(second.events.find((e) => e.type === 'cart')!.cart.items).toEqual([]);
    expect(said(second)).toContain('has been placed'); // allowed: place_order returned placed
    expect(m.seen.every((s) => !s.tools.includes('place_order'))).toBe(true); // code placed it, not the model
  });

  it.each(['yes but make it two', 'haan par abhi mat karo', 'no', 'not yet', 'ruko', 'yes?', 'is it confirmed', 'yes, and add a coke', "don't place it", 'order biryani'])(
    'a hostile model gets no place_order after %j',
    async (msg) => {
      const d = plain('Delhi');
      let phase = 1;
      const { app, token, m } = await setup(({ call, tools }) => phase === 1 ? addAndPreview(d.id)({ call, prompt: null, tools }) : { calls: [{ name: 'place_order' }] });
      const first = await chat(app, token, 'get me something');
      phase = 2;
      const second = await chat(app, token, msg, first.conv);
      expect(await orders(app, token)).toHaveLength(0);
      expect(m.seen.slice(3).every((s) => !s.tools.includes('place_order'))).toBe(true);
      expect(second.events.filter((e) => e.type === 'order')).toHaveLength(0);
    },
  );

  it('a non-yes in between means an older preview is dead: a later yes cannot use it', async () => {
    const d = plain('Delhi');
    let phase = 1;
    const { app, token } = await setup(({ call, tools }) => phase === 1 ? addAndPreview(d.id)({ call, prompt: null, tools }) : tools.includes('place_order') ? { calls: [{ name: 'place_order' }] } : { text: 'Is it spicy? Mild.' });
    const first = await chat(app, token, 'get me something');
    phase = 2;
    await chat(app, token, 'is it spicy?', first.conv);
    await chat(app, token, 'yes', first.conv);
    expect(await orders(app, token)).toHaveLength(0);
  });

  it('a cart edit after the preview kills it, so the yes cannot place', async () => {
    const d = plain('Delhi');
    let phase = 1;
    const { app, token, m } = await setup(({ call, tools }) => phase === 1 ? addAndPreview(d.id)({ call, prompt: null, tools }) : tools.includes('place_order') ? { calls: [{ name: 'place_order' }] } : { text: 'Cart changed, let me preview again.' });
    const first = await chat(app, token, 'get me something');
    expect((await api(app.base, 'POST', '/api/cart/items', { token, body: { dish_id: d.id, quantity: 1 } })).status).toBe(200);
    phase = 2;
    await chat(app, token, 'yes', first.conv);
    expect(await orders(app, token)).toHaveLength(0);
    expect(m.seen.slice(3).every((s) => !s.tools.includes('place_order'))).toBe(true);
    const latest = (await api(app.base, 'GET', '/api/conversations/latest', { token })).json;
    expect(latest.preview).toBeNull();
  });

  it('an expired preview is not placeable', async () => {
    const d = plain('Delhi');
    let phase = 1;
    const { app, token, m } = await setup(({ call, tools }) => phase === 1 ? addAndPreview(d.id)({ call, prompt: null, tools }) : { text: 'ok' });
    const first = await chat(app, token, 'get me something');
    app.clock.t += 11 * 60_000;
    phase = 2;
    await chat(app, token, 'yes', first.conv);
    expect(m.seen.at(-1)!.tools).not.toContain('place_order');
    expect(await orders(app, token)).toHaveLength(0);
  });

  it('after a profile change the placement fails gracefully and no order exists', async () => {
    const d = plain('Delhi');
    let phase = 1;
    const { app, token } = await setup(({ call, tools }) => phase === 1 ? addAndPreview(d.id)({ call, prompt: null, tools }) : call === 3 ? { calls: [{ name: 'place_order' }] } : { text: 'Your address changed, so I need to preview again.' });
    const first = await chat(app, token, 'get me something');
    await api(app.base, 'PUT', '/api/profile', { token, body: { address: 'A different street 7' } });
    phase = 2;
    const r = await chat(app, token, 'yes', first.conv);
    expect(await orders(app, token)).toHaveLength(0);
    const end = r.events.find((e) => e.type === 'tool_end' && e.name === 'place_order')!;
    expect(end.ok).toBe(false);
    expect(end.summary).toMatch(/CART_CHANGED/);
    expect(types(r).at(-1)).toBe('done');
  });

  it('above 2000 the second confirmation needs a yes in yet another message', async () => {
    const cheap = pick((x, r) => r.city === 'Delhi' && r.is_open && x.price === 100);
    let phase = 1;
    let placeCalls = 0;
    const { app, token } = await setup(({ call, tools }) => {
      if (phase === 1) return addAndPreview(cheap.id, 21)({ call, prompt: null, tools });
      if (tools.includes('place_order') && placeCalls < 2) { placeCalls += 1; return { calls: [{ name: 'place_order' }] }; }
      return { text: placeCalls ? 'The total is above 2000. Please confirm the amount again.' : 'ok' };
    });
    const first = await chat(app, token, 'twenty one of those');
    expect(first.events.find((e) => e.type === 'preview')!.preview.total).toBe(2100);
    phase = 2;
    const second = await chat(app, token, 'yes', first.conv);
    expect(await orders(app, token)).toHaveLength(0);
    const previews = second.events.filter((e) => e.type === 'preview');
    expect(previews).toHaveLength(1);
    expect(previews[0]!.preview).toMatchObject({ step: 2, total: 2100 });
    expect(second.events.filter((e) => e.type === 'order')).toHaveLength(0);
    // one yes is one attempt: code calls place_order exactly once per message
    const ends = second.events.filter((e) => e.type === 'tool_end' && e.name === 'place_order');
    expect(ends.map((e) => e.ok)).toEqual([true]);
    placeCalls = 1;
    const third = await chat(app, token, 'yes, place the order', first.conv);
    expect(third.events.filter((e) => e.type === 'order')).toHaveLength(1);
    expect(await orders(app, token)).toHaveLength(1);
  });

  it('never lets a confirmation id reach the model, the client, the logs or storage', async () => {
    const d = plain('Delhi');
    let phase = 1;
    const { app, token, m } = await setup(({ call, tools }) => phase === 1 ? addAndPreview(d.id)({ call, prompt: null, tools }) : call === 3 ? { calls: [{ name: 'place_order' }] } : { text: 'ok' });
    const logs: string[] = [];
    const spy = (...a: unknown[]) => { logs.push(a.map(String).join(' ')); };
    const orig = { log: console.log, error: console.error };
    console.log = spy; console.error = spy;
    let first, second;
    try {
      first = await chat(app, token, 'get me something');
      phase = 2;
      second = await chat(app, token, 'yes', first.conv);
    } finally { console.log = orig.log; console.error = orig.error; }
    expect(JSON.stringify(m.seen.map((s) => s.prompt))).not.toMatch(/cnf_/);
    expect(first.raw + second.raw).not.toMatch(/cnf_/);
    expect(logs.join('\n')).not.toMatch(/cnf_/);
    const rows = await app.db.query<{ t: string }>(`SELECT (content || coalesce(tools::text,'')) AS t FROM messages`);
    expect(rows.rows.map((r) => r.t).join('')).not.toMatch(/cnf_/);
    const latest = (await api(app.base, 'GET', '/api/conversations/latest', { token })).json;
    expect(JSON.stringify(latest)).not.toMatch(/cnf_/);
  });
});

describe('stated limits and allergens', () => {
  it('a stated limit reaches preview, and stays for later turns until an order is placed', async () => {
    const d = plain('Delhi');
    expect(d.price).toBeGreaterThan(100);
    let phase = 1;
    const fresh = (prompt: unknown) => (prompt as { role: string }[]).at(-1)!.role === 'user';
    const { app, token } = await setup(({ call, prompt }) => phase === 1
      ? (call === 0 ? { calls: [{ name: 'add_to_cart', args: { dish_id: d.id } }] } : call === 1 ? { calls: [{ name: 'preview_order' }] } : { text: 'Over your limit.' })
      : fresh(prompt) ? { calls: [{ name: 'preview_order' }] } : { text: 'Done checking.' });
    const first = await chat(app, token, `get me this under ${d.price - 1}`);
    const e1 = first.events.find((e) => e.type === 'tool_end' && e.name === 'preview_order')!;
    expect(e1.ok).toBe(false);
    expect(e1.summary).toMatch(/OVER_LIMIT/);
    phase = 2;
    const second = await chat(app, token, 'ok try again', first.conv);
    expect(second.events.find((e) => e.type === 'tool_end' && e.name === 'preview_order')!.summary).toMatch(/OVER_LIMIT/);
    phase = 3;
    const third = await chat(app, token, `raise the limit to ${d.price + 50}`, first.conv);
    expect(third.events.find((e) => e.type === 'tool_end' && e.name === 'preview_order')!.ok).toBe(true);
  });

  it('extra allergens stated in chat are applied even when the model forgets them', async () => {
    const withPeanut = pick((x, r) => r.city === 'Delhi' && r.is_open && x.allergens.includes('peanut'));
    const { app, token } = await setup(({ call }) => call === 0 ? { calls: [{ name: 'add_to_cart', args: { dish_id: withPeanut.id } }] } : { text: 'Sorry, that has peanuts.' });
    const r = await chat(app, token, 'I am allergic to peanuts, get me this');
    const end = r.events.find((e) => e.type === 'tool_end' && e.name === 'add_to_cart')!;
    expect(end.ok).toBe(false);
    expect(end.summary).toMatch(/ALLERGEN_CONFLICT/);
    expect((await api(app.base, 'GET', '/api/cart', { token })).json.items).toEqual([]);
  });

  it('the model cannot switch restaurants on its own', async () => {
    const a = plain('Delhi');
    const b = plain('Delhi', [a.restaurant_id]);
    const { app, token } = await setup(({ call }) => call === 0 ? { calls: [{ name: 'add_to_cart', args: { dish_id: a.id } }] } : call === 1 ? { calls: [{ name: 'add_to_cart', args: { dish_id: b.id, replace_cart: true } }] } : { text: 'That is another restaurant.' });
    const r = await chat(app, token, 'get me food');
    const ends = r.events.filter((e) => e.type === 'tool_end');
    expect(ends[1]!.summary).toMatch(/DIFFERENT_RESTAURANT/);
    expect((await api(app.base, 'GET', '/api/cart', { token })).json.items[0].dish_id).toBe(a.id);
  });
});

describe('text backstop', () => {
  it('a false "your order is placed" never reaches the user, nor the stored history', async () => {
    const { app, token } = await setup({ text: 'All good. Your order has been placed! Enjoy.' });
    const r = await chat(app, token, 'order me something nice');
    const out = said(r);
    expect(out).toContain('No order was placed just now.');
    expect(out).not.toMatch(/has been placed/);
    const latest = (await api(app.base, 'GET', '/api/conversations/latest', { token })).json;
    expect(JSON.stringify(latest.messages)).not.toMatch(/has been placed/);
  });
});

describe('conversations', () => {
  it('keeps messages with tool summaries and returns them from /conversations/latest with the pending preview', async () => {
    const d = plain('Delhi');
    const { app, token } = await setup(addAndPreview(d.id));
    const empty = (await api(app.base, 'GET', '/api/conversations/latest', { token })).json;
    expect(empty).toEqual({ conversation_id: null, messages: [], preview: null });
    const r = await chat(app, token, 'get me something');
    const latest = (await api(app.base, 'GET', '/api/conversations/latest', { token })).json;
    expect(latest.conversation_id).toBe(r.conv);
    expect(latest.messages.map((m: any) => m.role)).toEqual(['user', 'assistant']);
    expect(latest.messages[0].content).toBe('get me something');
    expect(latest.messages[1].tools.map((t: any) => t.name)).toEqual(['add_to_cart', 'preview_order']);
    expect(latest.messages[1].tools[0]).toMatchObject({ ok: true, summary: expect.any(String), duration_ms: expect.any(Number), id: expect.any(String), args: expect.any(Object) });
    expect(latest.preview).toMatchObject({ step: 1, total: d.price });
  });

  it('conversations are private: another user gets 404 and sees no history', async () => {
    const { app, token } = await setup({ text: 'hi there' });
    const r = await chat(app, token, 'hello');
    const other = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const attempt = await chat(app, other, 'hello', r.conv);
    expect(attempt.status).toBe(404);
    expect((await api(app.base, 'GET', '/api/conversations/latest', { token: other })).json.conversation_id).toBeNull();
  });

  it('sends only a bounded recent window plus the cart state', async () => {
    const { app, token, m } = await setup({ text: 'noted' });
    let conv: string | undefined;
    for (let i = 0; i < 12; i++) conv = (await chat(app, token, `message number ${i}`, conv)).conv;
    const last = m.seen.at(-1)!.prompt as any[];
    const nonSystem = last.filter((p) => p.role !== 'system');
    expect(nonSystem.length).toBeLessThanOrEqual(12);
    expect(JSON.stringify(last)).toMatch(/message number 11/);
    expect(JSON.stringify(last)).not.toMatch(/message number 0\b/);
    expect(JSON.stringify(last.filter((p) => p.role === 'system'))).toMatch(/Cart is empty/);
  });

  it('a second message while one is running gets 409, and the first finishes cleanly', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { app, token } = await setup((async () => { await gate; return { text: 'done waiting' }; }) as never);
    const a = chat(app, token, 'first');
    // wait until the first turn holds the conversation
    let conv: string | undefined;
    for (let i = 0; i < 100 && !conv; i++) {
      await new Promise((r) => setTimeout(r, 20));
      conv = (await api(app.base, 'GET', '/api/conversations/latest', { token })).json.conversation_id ?? undefined;
    }
    expect(conv).toBeTruthy();
    const b = await chat(app, token, 'second', conv);
    expect(b.status).toBe(409);
    expect(b.json.error.code).toBe('CONVERSATION_BUSY');
    release();
    const first = await a;
    expect(types(first).at(-1)).toBe('done');
    expect((await chat(app, token, 'third', conv)).status).toBe(200);
  });

  it('a client disconnect aborts the model and leaves a consistent state', async () => {
    const d = plain('Delhi');
    let stall = false;
    const { app, token } = await setup(({ call }) => {
      if (stall) return new Promise(() => undefined) as never;
      return call === 0 ? { calls: [{ name: 'add_to_cart', args: { dish_id: d.id } }] } : { text: 'ok' };
    });
    const first = await chat(app, token, 'warm up');
    stall = true;
    const ac = new AbortController();
    const pending = chat(app, token, 'this one is abandoned', first.conv, ac.signal).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 300));
    ac.abort();
    await pending;
    await new Promise((r) => setTimeout(r, 400));
    stall = false;
    // the lock is released, state is intact, no order exists, and the agent token was revoked
    const next = await chat(app, token, 'back again', first.conv);
    expect(next.status).toBe(200);
    expect(types(next).at(-1)).toBe('done');
    expect(await orders(app, token)).toHaveLength(0);
    const uid = (await api(app.base, 'GET', '/api/me', { token })).json.user.id;
    const open = await app.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM tokens WHERE kind='agent' AND revoked=false AND user_id=$1`, [uid]);
    expect(open.rows[0]!.n).toBe(0);
    const msgs = (await api(app.base, 'GET', '/api/conversations/latest', { token })).json.messages.map((m: any) => m.role);
    expect(msgs.filter((r: string) => r === 'user')).toHaveLength(3);
  });

  it('revokes its short-lived agent token when a turn ends', async () => {
    const { app, token } = await setup({ text: 'hi' });
    await chat(app, token, 'hi');
    const uid = (await api(app.base, 'GET', '/api/me', { token })).json.user.id;
    const r = await app.db.query<{ revoked: boolean; ttl: number }>(`SELECT revoked, expires_at - created_at AS ttl FROM tokens WHERE kind='agent' AND user_id=$1`, [uid]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ revoked: true, ttl: 600_000 });
  });
});

describe('limits', () => {
  it('rate limits per user', async () => {
    const { app, token } = await setup({ text: 'hi' }, { chatPerUserPerMin: 2 });
    expect((await chat(app, token, 'a')).status).toBe(200);
    expect((await chat(app, token, 'b')).status).toBe(200);
    const third = await chat(app, token, 'c');
    expect(third.status).toBe(429);
    expect(third.json.error.code).toBe('RATE_LIMITED');
    const other = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    expect((await chat(app, other, 'a')).status).toBe(200);
    app.clock.t += 61_000;
    expect((await chat(app, token, 'd')).status).toBe(200);
  });

  it('caps chat turns per day for the whole app', async () => {
    const { app, token } = await setup({ text: 'hi' }, { chatDailyLimit: 2, chatPerUserPerMin: 100 });
    const other = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    expect((await chat(app, token, 'a')).status).toBe(200);
    expect((await chat(app, other, 'a')).status).toBe(200);
    expect((await chat(app, token, 'b')).status).toBe(429);
    app.clock.t += 86_400_000;
    expect((await chat(app, token, 'c')).status).toBe(200);
  });
});

describe('behaviour added in review', () => {
  it('a yes after Genie asked about switching restaurants allows the switch, once', async () => {
    const a = plain('Delhi');
    const b = plain('Delhi', [a.restaurant_id]);
    const { app, token, m } = await setup(({ call }) => call === 0 ? { calls: [{ name: 'add_to_cart', args: { dish_id: a.id } }] } : call === 1 ? { calls: [{ name: 'add_to_cart', args: { dish_id: b.id, replace_cart: true } }] } : { text: 'Your cart is from another place. Start a new cart?' });
    const first = await chat(app, token, 'get me food');
    shared.use(({ call }: { call: number }) => call === 0 ? { calls: [{ name: 'add_to_cart', args: { dish_id: b.id, replace_cart: true } }] } : { text: 'Switched.' });
    void m;
    await chat(app, token, 'yes', first.conv);
    const cart = (await api(app.base, 'GET', '/api/cart', { token })).json;
    expect(cart.items.map((i: any) => i.dish_id)).toEqual([b.id]);
    expect(await orders(app, token)).toHaveLength(0);
  });

  it('"haan do kar do" after a preview never places the order', async () => {
    const d = plain('Delhi');
    const { app, token } = await setup(addAndPreview(d.id));
    const first = await chat(app, token, 'get me food');
    const seen: string[][] = [];
    shared.use(({ tools }: { tools: string[] }) => { seen.push(tools); return { text: 'ok' }; });
    await chat(app, token, 'haan do kar do', first.conv);
    expect(seen.flat()).not.toContain('place_order');
    expect(await orders(app, token)).toHaveLength(0);
  });

  it('talks truthfully about an earlier order after tracking it', async () => {
    const d = plain('Delhi');
    const { app, token } = await setup(addAndPreview(d.id));
    const first = await chat(app, token, 'get me food');
    shared.use(({ call }: { call: number }) => call === 0 ? { calls: [{ name: 'place_order' }] } : { text: 'Your order has been placed.' });
    await chat(app, token, 'yes', first.conv);
    expect(await orders(app, token)).toHaveLength(1);
    shared.use(({ call }: { call: number }) => call === 0 ? { calls: [{ name: 'track_order', args: {} }] } : { text: 'Your order is on its way.' });
    expect(said(await chat(app, token, 'where is my food', first.conv))).toContain('on its way');
  });

  it('applies a limit only the model understood', async () => {
    const d = plain('Delhi');
    const { app, token } = await setup(({ call }) => call === 0 ? { calls: [{ name: 'add_to_cart', args: { dish_id: d.id } }] } : call === 1 ? { calls: [{ name: 'preview_order', args: { max_total: d.price - 1 } }] } : { text: 'Too much.' });
    const r = await chat(app, token, 'get me food');
    expect(types(r)).not.toContain('preview');
    expect(r.events.filter((e) => e.type === 'tool_end')[1]!.summary).toMatch(/OVER_LIMIT/);
  });
});

describe('confirming needs no model', () => {
  const boom = () => { throw new Error('model is down'); };

  it('places the order, in the right language, while the model is down', async () => {
    const d = plain('Delhi');
    const { app, token } = await setup(addAndPreview(d.id));
    const first = await chat(app, token, 'ek dish mangwa do');
    shared.use(boom as never);
    const r = await chat(app, token, 'haan', first.conv);
    expect(types(r).filter((t) => t !== 'text')).toEqual(['start', 'tool_start', 'tool_end', 'order', 'cart', 'done']);
    expect(said(r)).toMatch(/order place ho gaya hai/);
    expect(r.events.at(-1)!.usage).toMatchObject({ input_tokens: 0, output_tokens: 0, cost_usd: 0, tool_calls: 1 });
    expect(r.raw).not.toMatch(/cnf_/);
    expect(await orders(app, token)).toHaveLength(1);
  });

  it('checks the cart from the button, keeps a stated limit, and never orders by itself', async () => {
    const d = plain('Delhi');
    const { app, token } = await setup({ text: 'Noted.' });
    await api(app.base, 'POST', '/api/cart/items', { token, body: { dish_id: d.id } });
    const first = await chat(app, token, `keep it under ${d.price - 1} rupees`);
    shared.use(boom as never);
    const over = await chat(app, token, 'Check my order', first.conv);
    expect(types(over)).not.toContain('preview');
    expect(said(over)).toMatch(/Nothing has been ordered/);
    const fine = await chat(app, token, 'Check my order');
    expect(types(fine)).toContain('preview');
    expect(await orders(app, token)).toHaveLength(0);
  });

  it('explains a failed confirmation and orders nothing', async () => {
    const d = plain('Delhi');
    const { app, token } = await setup(addAndPreview(d.id));
    const first = await chat(app, token, 'get me food');
    const { profile } = (await api(app.base, 'GET', '/api/me', { token })).json;
    await api(app.base, 'PUT', '/api/profile', { token, body: { ...profile, address: 'A new address' } });
    shared.use(boom as never);
    const r = await chat(app, token, 'yes', first.conv);
    expect(said(r)).toMatch(/Nothing has been ordered/);
    expect(await orders(app, token)).toHaveLength(0);
  });
});

describe('swaps need the user to ask', () => {
  it('drops the old dish only when the message asks for a swap', async () => {
    const a = plain('Delhi');
    const b = pick((d) => d.restaurant_id === a.restaurant_id && d.id !== a.id);
    const { app, token } = await setup({ text: 'ok' });
    await api(app.base, 'POST', '/api/cart/items', { token, body: { dish_id: a.id } });
    const swap = ({ call }: { call: number }) => call === 0 ? { calls: [{ name: 'add_to_cart', args: { dish_id: b.id, replace_dish_id: a.id } }] } : { text: 'Done.' };
    const cart = async () => (await api(app.base, 'GET', '/api/cart', { token })).json.items.map((i: any) => i.dish_id).sort();
    shared.use(swap);
    const first = await chat(app, token, 'also add one more dish');
    expect(await cart()).toEqual([a.id, b.id].sort());
    await api(app.base, 'POST', '/api/cart/items', { token, body: { dish_id: b.id, mode: 'set', quantity: 0 } });
    shared.use(swap);
    await chat(app, token, 'swap the first one for something less spicy', first.conv);
    expect(await cart()).toEqual([b.id]);
  });
});
