import type { ApiError } from '../lib/api';
import type { Cart, ChatEvent, Conversation, Order, Preview, ToolRecord, Usage } from '../lib/types';

export type ToolStep = Pick<ToolRecord, 'id' | 'name' | 'args'> & {
  result?: Pick<ToolRecord, 'ok' | 'summary' | 'duration_ms'>;
};

export type Block =
  | { kind: 'text'; text: string }
  | { kind: 'tools'; steps: ToolStep[] }
  | { kind: 'preview'; preview: Preview }
  | { kind: 'order'; order: Order };

export interface UserTurn { id: string; role: 'user'; text: string }
export interface GenieTurn {
  id: string;
  role: 'assistant';
  blocks: Block[];
  status: 'streaming' | 'done' | 'stopped' | 'error';
  error?: { code: string; message: string };
  usage?: Usage;
}
export type Turn = UserTurn | GenieTurn;

export interface ChatState {
  history: 'loading' | 'ready' | 'error';
  turns: Turn[];
  /** The one preview a "yes" would act on. Null as soon as the cart changes. */
  pending: Preview | null;
}

export const initialChat: ChatState = { history: 'loading', turns: [], pending: null };

export type ChatAction =
  | { type: 'history_loading' }
  | { type: 'history'; conversation: Conversation }
  | { type: 'history_failed' }
  | { type: 'send'; id: string; text: string; retry: boolean }
  | { type: 'event'; event: ChatEvent; cartChanged?: boolean }
  | { type: 'stopped' }
  | { type: 'failed'; error: Pick<ApiError, 'code' | 'message'> }
  | { type: 'cart_changed' }
  | { type: 'reset' };

/**
 * Whether a preview card may still be answered. The server never sends the confirmation id to the browser,
 * so cards are told apart by the preview object itself.
 */
export function isCurrent(state: Pick<ChatState, 'pending'>, preview: Preview): boolean {
  return state.pending !== null && state.pending === preview;
}

function restore({ messages, preview }: Conversation): ChatState {
  const turns: Turn[] = messages.map((m, i) => {
    const id = `h${i}`;
    if (m.role === 'user') return { id, role: 'user', text: m.content };
    const blocks: Block[] = [];
    if (m.tools?.length) {
      blocks.push({
        kind: 'tools',
        steps: m.tools.map(({ id: toolId, name, args, ...result }) => ({ id: toolId, name, args, result })),
      });
    }
    if (m.content) blocks.push({ kind: 'text', text: m.content });
    return { id, role: 'assistant', blocks, status: 'done' };
  });
  if (preview) {
    const last = turns.at(-1);
    const block: Block = { kind: 'preview', preview };
    if (last?.role === 'assistant') last.blocks.push(block);
    else turns.push({ id: 'h-preview', role: 'assistant', blocks: [block], status: 'done' });
  }
  return { history: 'ready', turns, pending: preview };
}

function addEvent(blocks: Block[], event: ChatEvent): Block[] {
  const last = blocks.at(-1);
  switch (event.type) {
    case 'text':
      return last?.kind === 'text'
        ? [...blocks.slice(0, -1), { kind: 'text', text: last.text + event.delta }]
        : [...blocks, { kind: 'text', text: event.delta }];
    case 'tool_start': {
      const step: ToolStep = { id: event.id, name: event.name, args: event.args };
      return last?.kind === 'tools'
        ? [...blocks.slice(0, -1), { kind: 'tools', steps: [...last.steps, step] }]
        : [...blocks, { kind: 'tools', steps: [step] }];
    }
    case 'tool_end': {
      const { ok, summary, duration_ms } = event;
      return blocks.map((b) => (b.kind === 'tools'
        ? { ...b, steps: b.steps.map((s) => (s.id === event.id ? { ...s, result: { ok, summary, duration_ms } } : s)) }
        : b));
    }
    case 'preview':
      return [...blocks, { kind: 'preview', preview: event.preview }];
    case 'order':
      return [...blocks, { kind: 'order', order: event.order }];
    default:
      return blocks;
  }
}

function updateLast(state: ChatState, change: (turn: GenieTurn) => GenieTurn): ChatState {
  const last = state.turns.at(-1);
  if (last?.role !== 'assistant') return state;
  return { ...state, turns: [...state.turns.slice(0, -1), change(last)] };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'history_loading':
      return { ...state, history: 'loading' };
    case 'history_failed':
      return { ...state, history: 'error' };
    case 'history':
      return restore(action.conversation);
    case 'send': {
      const reply: GenieTurn = { id: `${action.id}-g`, role: 'assistant', blocks: [], status: 'streaming' };
      // A retry replaces the failed reply and keeps the message above it.
      const turns = action.retry
        ? state.turns.slice(0, -1)
        : [...state.turns, { id: action.id, role: 'user' as const, text: action.text }];
      // Any new message answers or cancels the waiting preview on the server, so its card closes here too.
      return { ...state, turns: [...turns, reply], pending: null };
    }
    case 'event': {
      const { event } = action;
      if (event.type === 'cart') return action.cartChanged ? { ...state, pending: null } : state;
      let next = updateLast(state, (t) => ({ ...t, blocks: addEvent(t.blocks, event) }));
      if (event.type === 'done') next = updateLast(next, (t) => ({ ...t, status: 'done', usage: event.usage }));
      if (event.type === 'preview') next = { ...next, pending: event.preview };
      if (event.type === 'order') next = { ...next, pending: null };
      return next;
    }
    case 'stopped':
      return updateLast(state, (t) => ({ ...t, status: 'stopped' }));
    case 'failed':
      return updateLast(state, (t) => ({
        ...t, status: 'error', error: { code: action.error.code, message: action.error.message },
      }));
    case 'cart_changed':
      return { ...state, pending: null };
    case 'reset':
      return { ...initialChat, history: 'ready' };
  }
}

const signature = (cart: Cart | null) =>
  JSON.stringify([cart?.total ?? 0, cart?.items.map((i) => [i.dish_id, i.quantity]) ?? []]);
export const sameCart = (a: Cart | null, b: Cart | null) => signature(a) === signature(b);
