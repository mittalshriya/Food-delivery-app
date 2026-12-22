import { randomBytes } from 'node:crypto';
import type { Ctx } from '../ctx.js';
import type { Queryable } from '../db/index.js';
import { AppError, validation } from '../domain/errors.js';
import { fingerprint } from '../domain/fingerprint.js';
import { displayAddress } from '../domain/vocab.js';
import { blockingError, cartWarnings, evaluateCart, loadCartRows, lockUser, type CartEval, type Warning } from './cart.js';
import { insertOrder, loadOrder, type Order } from './orders.js';
import { getProfile, type Profile } from './profile.js';

export interface Preview {
  confirmation_id: string;
  step: 1 | 2;
  expires_at: string;
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; veg_type: string; spice_level: number; allergens: string[]; unit_price: number; quantity: number; line_total: number }[];
  total: number;
  address: string;
  eta_minutes: number;
  warnings: Warning[];
  message: string;
}

export type PlaceResult =
  | { status: 'placed'; order: Order; message: string }
  | { status: 'needs_second_confirmation'; confirmation_id: string; step: 2; expires_at: string; total: number; message: string; preview: Preview };

interface ConfRow {
  id: string; user_id: string; fingerprint: string; snapshot: Snapshot; total: number; step: number; status: string; expires_at: number;
}
interface Snapshot { max_total: number | null }

const newConfirmationId = () => `cnf_${randomBytes(12).toString('base64url')}`;

const fp = (userId: string, profile: Profile, avoid: string[], ev: CartEval) => fingerprint({
  userId, restaurantId: ev.restaurant.id, items: ev.lines.map((l) => ({ dish_id: l.dish_id, quantity: l.quantity, unit_price: l.unit_price })),
  address: displayAddress(profile.address, profile.city), lat: profile.lat, lng: profile.lng, diet: profile.diet, allergens: profile.allergens, avoid, total: ev.total,
});

function toPreview(ctx: Ctx, profile: Profile, ev: CartEval, id: string, step: 1 | 2, expiresAt: number): Preview {
  const warnings = cartWarnings(ev, profile).filter((w) => w.code === 'OVER_BUDGET');
  const high = ev.total > ctx.config.highValueThreshold;
  if (high) warnings.push({ code: 'HIGH_VALUE', message: `Orders above ₹${ctx.config.highValueThreshold} need a second, separate confirmation after the first place_order call.` });
  return {
    confirmation_id: id, step, expires_at: new Date(expiresAt).toISOString(),
    restaurant: { id: ev.restaurant.id, name: ev.restaurant.name },
    items: ev.lines.map((l) => ({ dish_id: l.dish_id, name: l.name, veg_type: l.veg_type, spice_level: l.spice_level, allergens: l.allergens, unit_price: l.unit_price, quantity: l.quantity, line_total: l.line_total })),
    total: ev.total, address: displayAddress(profile.address, profile.city), eta_minutes: ev.eta, warnings,
    message: step === 2
      ? `This order is above ₹${ctx.config.highValueThreshold}. Show the user the total of ₹${ev.total} and ask for a second, explicit yes before calling place_order with this id.`
      : 'Show this summary to the user (items, total, address, ETA, warnings) and wait for their explicit yes before calling place_order with this id. Nothing has been ordered yet.',
  };
}

export async function previewOrder(ctx: Ctx, userId: string, input: { max_total?: number }): Promise<Preview> {
  const max = input.max_total;
  if (max !== undefined && max !== null && (typeof max !== 'number' || !Number.isFinite(max) || max <= 0)) {
    throw validation('max_total must be a positive number of rupees.', { field: 'max_total' });
  }
  return ctx.db.tx(async (q) => {
    await lockUser(q, userId);
    const profile = await getProfile(q, userId);
    const rows = await loadCartRows(q, userId);
    if (!rows) throw new AppError('EMPTY_CART', 'The cart is empty. Add a dish first.');
    const ev = evaluateCart(ctx, profile, rows);
    const err = blockingError(ev, profile, { checkArea: true });
    if (err) throw err;
    if (max !== undefined && max !== null && ev.total > max) {
      throw new AppError('OVER_LIMIT', `The cart total ₹${ev.total} is above the stated limit of ₹${max}. Remove or swap items, or ask the user to raise the limit.`, { total: ev.total, max_total: max });
    }
    const id = newConfirmationId();
    const now = ctx.now();
    const expires = now + ctx.config.confirmationTtlMs;
    await q.query(
      'INSERT INTO confirmations (id,user_id,fingerprint,snapshot,total,step,status,created_at,expires_at) VALUES ($1,$2,$3,$4::jsonb,$5,1,$6,$7,$8)',
      [id, userId, fp(userId, profile, rows.avoid, ev), JSON.stringify({ max_total: max ?? null } satisfies Snapshot), ev.total, 'open', now, expires],
    );
    return toPreview(ctx, profile, ev, id, 1, expires);
  });
}

async function placeInTx(ctx: Ctx, q: Queryable, userId: string, confirmationId: string): Promise<{ result: PlaceResult; order?: Order }> {
  // One lock per user serialises every place, preview and cart edit for that user, on PGlite and real Postgres alike.
  await lockUser(q, userId);
  const c = (await q.query<ConfRow>(
    'SELECT id,user_id,fingerprint,snapshot,total,step,status,expires_at FROM confirmations WHERE id=$1 AND user_id=$2 FOR UPDATE', [confirmationId, userId],
  )).rows[0];
  if (!c) throw new AppError('CONFIRMATION_INVALID', 'Unknown confirmation id. Call preview_order, show the user the summary, and use the id it returns.');
  if (c.status === 'used') throw new AppError('CONFIRMATION_USED', 'This confirmation id has already been used. Call preview_order again for a new one.');
  if (c.status !== 'open') throw new AppError('CONFIRMATION_INVALID', 'This confirmation id is no longer valid. Call preview_order again.');
  if (ctx.now() > c.expires_at) throw new AppError('CONFIRMATION_EXPIRED', 'This confirmation id expired. Call preview_order again and ask the user to confirm again.');

  const profile = await getProfile(q, userId);
  const rows = await loadCartRows(q, userId);
  if (!rows) throw new AppError('CART_CHANGED', 'The cart is now empty, so this confirmation no longer matches. Call preview_order again.');
  const ev = evaluateCart(ctx, profile, rows);
  const err = blockingError(ev, profile, { checkArea: true });
  if (err) throw err;
  if (fp(userId, profile, rows.avoid, ev) !== c.fingerprint) {
    throw new AppError('CART_CHANGED', 'The cart, address or restrictions changed after the preview. Call preview_order again and show the user the new summary.');
  }
  const max = c.snapshot.max_total;
  if (max !== null && ev.total > max) throw new AppError('OVER_LIMIT', `The total ₹${ev.total} is above the stated limit of ₹${max}.`, { total: ev.total, max_total: max });

  await q.query(`UPDATE confirmations SET status='used' WHERE id=$1`, [c.id]);

  if (ev.total > ctx.config.highValueThreshold && c.step === 1) {
    const id = newConfirmationId();
    const now = ctx.now();
    const expires = now + ctx.config.confirmationTtlMs;
    await q.query(
      'INSERT INTO confirmations (id,user_id,fingerprint,snapshot,total,step,status,created_at,expires_at) VALUES ($1,$2,$3,$4::jsonb,$5,2,$6,$7,$8)',
      [id, userId, c.fingerprint, JSON.stringify(c.snapshot), ev.total, 'open', now, expires],
    );
    const preview = toPreview(ctx, profile, ev, id, 2, expires);
    return {
      result: {
        status: 'needs_second_confirmation', confirmation_id: id, step: 2, expires_at: preview.expires_at, total: ev.total, preview,
        message: `No order was placed. The total ₹${ev.total} is above ₹${ctx.config.highValueThreshold}, so ask the user to confirm this amount again. Only after a second explicit yes, call place_order with the new confirmation_id.`,
      },
    };
  }

  const placed = await insertOrder(ctx, q, {
    userId, confirmationId: c.id, restaurantId: ev.restaurant.id, total: ev.total, address: displayAddress(profile.address, profile.city), lat: profile.lat, lng: profile.lng, eta: ev.eta,
    items: ev.lines.map((l) => ({ dish_id: l.dish_id, name: l.name, unit_price: l.unit_price, quantity: l.quantity })),
  });
  await q.query('DELETE FROM carts WHERE user_id=$1', [userId]); // cascades to items; also resets the per-order avoid list
  const order = await loadOrder(ctx, q, placed.id);
  return { result: { status: 'placed', order, message: `Order ${order.id} placed. Total ₹${order.total}. Estimated delivery in about ${order.eta_minutes} minutes.` }, order };
}

export async function placeOrder(ctx: Ctx, userId: string, confirmationId: unknown): Promise<PlaceResult> {
  if (typeof confirmationId !== 'string' || !confirmationId.trim()) {
    throw validation('confirmation_id is required. Call preview_order first and pass the id it returns.', { field: 'confirmation_id' });
  }
  let outcome: Awaited<ReturnType<typeof placeInTx>> | undefined;
  await ctx.db.tx(async (q) => { outcome = await placeInTx(ctx, q, userId, confirmationId.trim()); });
  if (outcome?.order) {
    ctx.events.emit('cart', { userId });
    ctx.events.emit('order', { userId, order: outcome.order });
    ctx.simulator.kick();
  }
  return outcome!.result;
}
