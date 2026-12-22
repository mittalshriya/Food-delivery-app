import { randomBytes } from 'node:crypto';
import type { Ctx } from '../ctx.js';
import { AppError, notFound } from '../domain/errors.js';
import type { Preview } from '../services/checkout.js';

/** A preview waiting for the user's yes. The id never leaves the server: not to the model, the client or the logs. */
export interface Pending {
  confirmation_id: string;
  step: 1 | 2;
  /** The conversation turn in which it was shown. A yes only counts in a LATER turn. */
  turn: number;
  expires_at: number;
  total: number;
  preview: Omit<Preview, 'confirmation_id'>;
}

export interface Conv {
  id: string;
  user_id: string;
  turn: number;
  pending: Pending | null;
  /** A price limit the user stated in chat. Applies to every preview until changed or an order is placed. */
  max_total: number | null;
  /** Extra allergens stated in chat. Persist until an order is placed. */
  avoid: string[];
}

export interface ToolTrace { id: string; name: string; args: unknown; ok: boolean; summary: string; duration_ms: number }
export interface StoredMessage { role: 'user' | 'assistant'; content: string; tools?: ToolTrace[] }

/** Conversations being served right now. The cart-change hook edits these in memory first, so no turn can act on a stale preview. */
const live = new Map<string, Conv>();
/** One queue per user keeps database writes of pending state in the order they were requested. */
const queues = new Map<string, Promise<unknown>>();
const busy = new Set<string>();

function enqueue<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(userId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  queues.set(userId, next.catch(() => undefined));
  return next;
}

export const pendingUsable = (c: Conv, now: number): Pending | null =>
  c.pending && c.pending.turn < c.turn && c.pending.expires_at >= now ? c.pending : null;

export function acquire(convId: string): void {
  if (busy.has(convId)) throw new AppError('CONVERSATION_BUSY', 'Genie is still answering your last message. Wait for it to finish.');
  busy.add(convId);
}
export function release(convId: string): void { busy.delete(convId); live.delete(convId); }
export function track(conv: Conv): void { live.set(conv.id, conv); }

export async function persist(ctx: Ctx, c: Conv): Promise<void> {
  await enqueue(c.user_id, () => ctx.db.query(
    'UPDATE conversations SET turn=$2,pending=$3::jsonb,max_total=$4,avoid=$5::jsonb,updated_at=$6 WHERE id=$1',
    [c.id, c.turn, c.pending ? JSON.stringify(c.pending) : null, c.max_total, JSON.stringify(c.avoid), ctx.now()],
  ));
}

/** Any cart change makes an outstanding preview stale. */
export function clearPendingForUser(ctx: Ctx, userId: string): void {
  for (const c of live.values()) if (c.user_id === userId) c.pending = null;
  void enqueue(userId, () => ctx.db.query('UPDATE conversations SET pending=NULL WHERE user_id=$1 AND pending IS NOT NULL', [userId])).catch(() => undefined);
}

interface Row { id: string; user_id: string; turn: number; pending: Pending | null; max_total: number | null; avoid: string[] }
const toConv = (r: Row): Conv => ({ id: r.id, user_id: r.user_id, turn: r.turn, pending: r.pending, max_total: r.max_total, avoid: r.avoid });

export async function createConversation(ctx: Ctx, userId: string): Promise<Conv> {
  const id = `cv_${randomBytes(9).toString('base64url')}`;
  const now = ctx.now();
  await ctx.db.query('INSERT INTO conversations (id,user_id,created_at,updated_at) VALUES ($1,$2,$3,$3)', [id, userId, now]);
  return { id, user_id: userId, turn: 0, pending: null, max_total: null, avoid: [] };
}

/** Another user's conversation id is NOT_FOUND, same as an unknown one. */
export async function loadConversation(ctx: Ctx, userId: string, id: string): Promise<Conv> {
  await queues.get(userId); // let queued pending-state writes land first
  const r = await ctx.db.query<Row>('SELECT id,user_id,turn,pending,max_total,avoid FROM conversations WHERE id=$1 AND user_id=$2', [id, userId]);
  if (!r.rows[0]) throw notFound('Conversation');
  return toConv(r.rows[0]);
}

export async function latestConversation(ctx: Ctx, userId: string): Promise<Conv | null> {
  await queues.get(userId);
  const r = await ctx.db.query<Row>('SELECT id,user_id,turn,pending,max_total,avoid FROM conversations WHERE user_id=$1 ORDER BY updated_at DESC, id DESC LIMIT 1', [userId]);
  return r.rows[0] ? toConv(r.rows[0]) : null;
}

export async function addMessage(ctx: Ctx, convId: string, m: StoredMessage): Promise<void> {
  await ctx.db.query(
    `INSERT INTO messages (conversation_id,seq,role,content,tools,created_at)
     SELECT $1, coalesce(max(seq)+1, 0), $2, $3, $4::jsonb, $5 FROM messages WHERE conversation_id=$1`,
    [convId, m.role, m.content, m.tools ? JSON.stringify(m.tools) : null, ctx.now()],
  );
}

export async function recentMessages(ctx: Ctx, convId: string, limit: number): Promise<StoredMessage[]> {
  const r = await ctx.db.query<StoredMessage>('SELECT role,content,tools FROM messages WHERE conversation_id=$1 ORDER BY seq DESC LIMIT $2', [convId, limit]);
  return r.rows.reverse().map((m) => (m.tools ? m : { role: m.role, content: m.content }));
}

export async function allMessages(ctx: Ctx, convId: string): Promise<StoredMessage[]> {
  const r = await ctx.db.query<StoredMessage>('SELECT role,content,tools FROM messages WHERE conversation_id=$1 ORDER BY seq', [convId]);
  return r.rows.map((m) => (m.tools ? m : { role: m.role, content: m.content }));
}

// ---- limits ----
const hits = new Map<string, number[]>();

/** Per-user rate limit and the global daily cap. Throws RATE_LIMITED. */
export async function takeChatSlot(ctx: Ctx, userId: string): Promise<void> {
  const now = ctx.now();
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= ctx.config.chatPerUserPerMin) throw new AppError('RATE_LIMITED', 'You are sending messages too quickly. Wait a few seconds and try again.');
  const day = new Date(now).toISOString().slice(0, 10);
  const r = await ctx.db.query<{ n: number }>('INSERT INTO chat_usage (day,n) VALUES ($1,1) ON CONFLICT (day) DO UPDATE SET n=chat_usage.n+1 RETURNING n', [day]);
  if ((r.rows[0]?.n ?? 0) > ctx.config.chatDailyLimit) throw new AppError('RATE_LIMITED', 'Genie has reached its daily limit. Please try again tomorrow, or use the menu to order directly.');
  recent.push(now);
  hits.set(userId, recent);
}
