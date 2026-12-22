import { randomInt } from 'node:crypto';
import type { Ctx } from '../ctx.js';
import type { Queryable } from '../db/index.js';
import { AppError, notFound, validation } from '../domain/errors.js';

export const STATUSES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'] as const;
export type OrderStatus = (typeof STATUSES)[number];
const NEXT: Partial<Record<OrderStatus, OrderStatus>> = { PLACED: 'ACCEPTED', ACCEPTED: 'PREPARING', PREPARING: 'OUT_FOR_DELIVERY', OUT_FOR_DELIVERY: 'DELIVERED' };
const STAGE_INDEX: Partial<Record<OrderStatus, number>> = { ACCEPTED: 0, PREPARING: 1, OUT_FOR_DELIVERY: 2, DELIVERED: 3 };

export interface Order {
  id: string;
  status: OrderStatus;
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; unit_price: number; quantity: number; line_total: number }[];
  total: number;
  address: string;
  eta_minutes: number;
  placed_at: string;
  cancellable: boolean;
  history: { status: OrderStatus; at: string }[];
}

interface OrderRow {
  id: string; user_id: string; restaurant_id: string; total: number; address: string; eta_minutes: number;
  status: OrderStatus; placed_at: number; next_transition_at: number | null;
}

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const newOrderId = () => `TW-${Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')}`;

const iso = (ms: number) => new Date(ms).toISOString();
const delay = (ctx: Ctx, to: OrderStatus) => ctx.config.stageMs[STAGE_INDEX[to]!]! / ctx.config.simSpeed;
export const firstTransitionAt = (ctx: Ctx, placedAt: number) => placedAt + delay(ctx, 'ACCEPTED');

async function hydrate(ctx: Ctx, q: Queryable, rows: OrderRow[]): Promise<Order[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const items = await q.query<{ order_id: string; dish_id: string; name: string; unit_price: number; quantity: number }>(
    'SELECT order_id,dish_id,name,unit_price,quantity FROM order_items WHERE order_id = ANY($1::text[]) ORDER BY dish_id', [ids],
  );
  const events = await q.query<{ order_id: string; status: OrderStatus; at: number }>(
    'SELECT order_id,status,at FROM order_events WHERE order_id = ANY($1::text[]) ORDER BY order_id, seq', [ids],
  );
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    restaurant: { id: r.restaurant_id, name: ctx.catalogue.restaurants.get(r.restaurant_id)?.name ?? r.restaurant_id },
    items: items.rows.filter((i) => i.order_id === r.id).map((i) => ({ dish_id: i.dish_id, name: i.name, unit_price: i.unit_price, quantity: i.quantity, line_total: i.unit_price * i.quantity })),
    total: r.total, address: r.address, eta_minutes: r.eta_minutes, placed_at: iso(r.placed_at),
    cancellable: r.status === 'PLACED' || r.status === 'ACCEPTED',
    history: events.rows.filter((e) => e.order_id === r.id).map((e) => ({ status: e.status, at: iso(e.at) })),
  }));
}

const COLS = 'id,user_id,restaurant_id,total,address,eta_minutes,status,placed_at,next_transition_at';

/** Applies every transition that is due. Each history entry is stamped with its scheduled time, so catching up late gives the same timeline. The row must be locked. */
async function applyDue(ctx: Ctx, q: Queryable, row: OrderRow): Promise<boolean> {
  let changed = false;
  const now = ctx.now();
  while (row.next_transition_at !== null && row.next_transition_at <= now && NEXT[row.status]) {
    const to = NEXT[row.status]!;
    const at = row.next_transition_at;
    const seq = (await q.query<{ n: number }>('SELECT count(*)::int AS n FROM order_events WHERE order_id=$1', [row.id])).rows[0]!.n;
    await q.query('INSERT INTO order_events (order_id,seq,status,at) VALUES ($1,$2,$3,$4)', [row.id, seq, to, at]);
    row.status = to;
    row.next_transition_at = NEXT[to] ? at + delay(ctx, NEXT[to]!) : null;
    changed = true;
  }
  if (changed) await q.query('UPDATE orders SET status=$2,next_transition_at=$3 WHERE id=$1', [row.id, row.status, row.next_transition_at]);
  return changed;
}

/** Catches up one order (locking it) and returns it. */
async function refresh(ctx: Ctx, userId: string | null, orderId: string): Promise<Order | null> {
  const out = await ctx.db.tx(async (q) => {
    const r = await q.query<OrderRow>(`SELECT ${COLS} FROM orders WHERE id=$1 ${userId ? 'AND user_id=$2' : ''} FOR UPDATE`, userId ? [orderId, userId] : [orderId]);
    const row = r.rows[0];
    if (!row) return null;
    const changed = await applyDue(ctx, q, row);
    const [order] = await hydrate(ctx, q, [row]);
    return { order: order!, changed, userId: row.user_id };
  });
  if (!out) return null;
  if (out.changed) ctx.events.emit('order', { userId: out.userId, order: out.order });
  return out.order;
}

async function dueFlag(ctx: Ctx, userId: string, orderId: string) {
  const r = await ctx.db.query<{ n: number | null }>('SELECT next_transition_at AS n FROM orders WHERE id=$1 AND user_id=$2', [orderId, userId]);
  return r.rows[0] ? { exists: true, due: r.rows[0].n !== null && r.rows[0].n <= ctx.now() } : { exists: false, due: false };
}

export async function getOrder(ctx: Ctx, userId: string, orderId: string): Promise<Order> {
  const f = await dueFlag(ctx, userId, orderId);
  if (!f.exists) throw notFound(`Order ${orderId}`);
  let order: Order | null;
  if (f.due) order = await refresh(ctx, userId, orderId);
  else {
    const r = await ctx.db.query<OrderRow>(`SELECT ${COLS} FROM orders WHERE id=$1 AND user_id=$2`, [orderId, userId]);
    order = r.rows[0] ? (await hydrate(ctx, ctx.db, [r.rows[0]]))[0]! : null;
  }
  if (!order) throw notFound(`Order ${orderId}`);
  if (order.status !== 'DELIVERED' && order.status !== 'CANCELLED') ctx.simulator.kick();
  return order;
}

export async function listOrders(ctx: Ctx, userId: string): Promise<Order[]> {
  const due = await ctx.db.query<{ id: string }>('SELECT id FROM orders WHERE user_id=$1 AND next_transition_at IS NOT NULL AND next_transition_at<=$2', [userId, ctx.now()]);
  for (const d of due.rows) await refresh(ctx, userId, d.id);
  const r = await ctx.db.query<OrderRow>(`SELECT ${COLS} FROM orders WHERE user_id=$1 ORDER BY placed_at DESC, id DESC LIMIT 100`, [userId]);
  const orders = await hydrate(ctx, ctx.db, r.rows);
  if (orders.some((o) => o.cancellable || o.status === 'PREPARING' || o.status === 'OUT_FOR_DELIVERY')) ctx.simulator.kick();
  return orders;
}

export async function trackOrder(ctx: Ctx, userId: string, orderId?: string): Promise<Order> {
  if (orderId) return getOrder(ctx, userId, orderId.trim());
  const latest = await ctx.db.query<{ id: string }>('SELECT id FROM orders WHERE user_id=$1 ORDER BY placed_at DESC, id DESC LIMIT 1', [userId]);
  if (!latest.rows[0]) throw notFound('Order (you have not placed any yet)');
  return getOrder(ctx, userId, latest.rows[0].id);
}

/** Cancels in PLACED or ACCEPTED only. The row lock makes this safe against the simulator and double clicks. */
export async function cancelOrder(ctx: Ctx, userId: string, orderId: unknown): Promise<Order> {
  if (typeof orderId !== 'string' || !orderId.trim()) throw validation('order_id is required.', { field: 'order_id' });
  const id = orderId.trim();
  const out = await ctx.db.tx(async (q) => {
    const r = await q.query<OrderRow>(`SELECT ${COLS} FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE`, [id, userId]);
    const row = r.rows[0];
    if (!row) throw notFound(`Order ${id}`);
    await applyDue(ctx, q, row); // the order may genuinely have moved on already
    if (row.status !== 'PLACED' && row.status !== 'ACCEPTED') {
      throw new AppError('NOT_CANCELLABLE', `Order ${id} is ${row.status} and can no longer be cancelled. Only PLACED or ACCEPTED orders can be cancelled.`, { status: row.status });
    }
    const seq = (await q.query<{ n: number }>('SELECT count(*)::int AS n FROM order_events WHERE order_id=$1', [id])).rows[0]!.n;
    await q.query('INSERT INTO order_events (order_id,seq,status,at) VALUES ($1,$2,$3,$4)', [id, seq, 'CANCELLED', ctx.now()]);
    await q.query(`UPDATE orders SET status='CANCELLED',next_transition_at=NULL WHERE id=$1`, [id]);
    row.status = 'CANCELLED';
    row.next_transition_at = null;
    return (await hydrate(ctx, q, [row]))[0]!;
  });
  ctx.events.emit('order', { userId, order: out });
  return out;
}

/** Called by checkout inside its transaction. */
export async function insertOrder(ctx: Ctx, q: Queryable, o: {
  userId: string; confirmationId: string; restaurantId: string; total: number; address: string; lat: number; lng: number; eta: number;
  items: { dish_id: string; name: string; unit_price: number; quantity: number }[];
}): Promise<{ id: string; row: OrderRow }> {
  const id = newOrderId();
  const now = ctx.now();
  const next = firstTransitionAt(ctx, now);
  await q.query(
    `INSERT INTO orders (id,user_id,confirmation_id,restaurant_id,total,address,lat,lng,eta_minutes,status,placed_at,next_transition_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'PLACED',$10,$11)`,
    [id, o.userId, o.confirmationId, o.restaurantId, o.total, o.address, o.lat, o.lng, o.eta, now, next],
  );
  for (const i of o.items) {
    await q.query('INSERT INTO order_items (order_id,dish_id,name,unit_price,quantity) VALUES ($1,$2,$3,$4,$5)', [id, i.dish_id, i.name, i.unit_price, i.quantity]);
  }
  await q.query(`INSERT INTO order_events (order_id,seq,status,at) VALUES ($1,0,'PLACED',$2)`, [id, now]);
  return { id, row: { id, user_id: o.userId, restaurant_id: o.restaurantId, total: o.total, address: o.address, eta_minutes: o.eta, status: 'PLACED', placed_at: now, next_transition_at: next } };
}

export async function loadOrder(ctx: Ctx, q: Queryable, id: string): Promise<Order> {
  const r = await q.query<OrderRow>(`SELECT ${COLS} FROM orders WHERE id=$1`, [id]);
  return (await hydrate(ctx, q, r.rows))[0]!;
}

/** Advances every due order across all users. Used by the simulator timer. Returns how many orders are still active. */
export async function advanceAllDue(ctx: Ctx): Promise<{ advanced: number; nextAt: number | null }> {
  let advanced = 0;
  for (let guard = 0; guard < 20; guard++) {
    const due = await ctx.db.query<{ id: string }>('SELECT id FROM orders WHERE next_transition_at IS NOT NULL AND next_transition_at<=$1 ORDER BY next_transition_at LIMIT 100', [ctx.now()]);
    if (!due.rows.length) break;
    for (const d of due.rows) { await refresh(ctx, null, d.id); advanced++; }
  }
  const n = await ctx.db.query<{ n: number | null }>('SELECT min(next_transition_at) AS n FROM orders WHERE next_transition_at IS NOT NULL');
  return { advanced, nextAt: n.rows[0]?.n ?? null };
}

