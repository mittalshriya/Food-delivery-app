import type { Ctx } from '../ctx.js';
import type { Queryable } from '../db/index.js';
import { AppError, notFound, validation } from '../domain/errors.js';
import { etaMinutes, haversineKm } from '../domain/eta.js';
import { violations, type Violation } from '../domain/rules.js';
import { normalizeAllergens, type Allergen } from '../domain/vocab.js';
import { getProfile, type Profile } from './profile.js';
import type { Dish, Restaurant } from './catalogue.js';

export interface Warning { code: string; message: string }
export interface CartItem {
  dish_id: string; name: string; veg_type: string; spice_level: number; allergens: string[];
  unit_price: number; quantity: number; line_total: number;
}
export interface Cart {
  restaurant: { id: string; name: string; cuisine: string; is_open: boolean } | null;
  items: CartItem[];
  total: number;
  item_count: number;
  eta_minutes: number | null;
  avoid_allergens: string[];
  warnings: Warning[];
}

export interface CartRows {
  restaurantId: string;
  avoid: Allergen[];
  items: { dish_id: string; quantity: number }[];
}

export const lockUser = async (q: Queryable, userId: string) => { await q.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId]); };

export async function loadCartRows(q: Queryable, userId: string): Promise<CartRows | null> {
  const c = await q.query<{ restaurant_id: string; avoid_allergens: Allergen[] }>('SELECT restaurant_id,avoid_allergens FROM carts WHERE user_id=$1', [userId]);
  const row = c.rows[0];
  if (!row) return null;
  const items = await q.query<{ dish_id: string; quantity: number }>('SELECT dish_id,quantity FROM cart_items WHERE user_id=$1 ORDER BY added_at, dish_id', [userId]);
  if (!items.rows.length) return null;
  return { restaurantId: row.restaurant_id, avoid: row.avoid_allergens, items: items.rows };
}

export interface CartEval {
  restaurant: Restaurant;
  lines: (CartItem & { dish: Dish })[];
  total: number;
  itemCount: number;
  eta: number;
  violations: Violation[];
  closed: boolean;
  outOfArea: boolean;
}

export function evaluateCart(ctx: Ctx, profile: Profile, rows: CartRows): CartEval {
  const restaurant = ctx.catalogue.restaurants.get(rows.restaurantId)!;
  const lines = rows.items.map((i) => {
    const dish = ctx.catalogue.dishes.get(i.dish_id)!;
    return {
      dish, dish_id: dish.id, name: dish.name, veg_type: dish.veg_type, spice_level: dish.spice_level, allergens: dish.allergens,
      unit_price: dish.price, quantity: i.quantity, line_total: dish.price * i.quantity,
    };
  });
  const prep = Math.max(...lines.map((l) => l.dish.prep_minutes));
  const eta = etaMinutes(prep, haversineKm(restaurant, profile), ctx.config.travelSpeedKmh);
  return {
    restaurant, lines,
    total: lines.reduce((s, l) => s + l.line_total, 0),
    itemCount: lines.reduce((s, l) => s + l.quantity, 0),
    eta,
    violations: violations({ diet: profile.diet, allergens: profile.allergens, avoid: rows.avoid }, lines.map((l) => l.dish)),
    closed: !restaurant.is_open,
    outOfArea: restaurant.city !== profile.city,
  };
}

/** Blocking problems, in the order they are reported. Used by add, preview and place so none can skip a rule. */
export function blockingError(ev: CartEval, profile: Profile, opts: { checkArea: boolean }): AppError | null {
  if (ev.closed) return new AppError('RESTAURANT_CLOSED', `${ev.restaurant.name} is closed and cannot take orders right now.`, { restaurant_id: ev.restaurant.id });
  const allergen = ev.violations.filter((v) => v.code === 'ALLERGEN_CONFLICT');
  if (allergen.length) {
    return new AppError('ALLERGEN_CONFLICT', `Cart has items that conflict with the allergen restrictions: ${allergen.map((v) => v.name).join(', ')}.`, { items: allergen.map((v) => ({ dish_id: v.dish_id, name: v.name, allergens: v.allergens })) });
  }
  const diet = ev.violations.filter((v) => v.code === 'DIET_CONFLICT');
  if (diet.length) return new AppError('DIET_CONFLICT', `Cart has items that do not fit a ${profile.diet} diet: ${diet.map((v) => v.name).join(', ')}.`, { items: diet.map((v) => ({ dish_id: v.dish_id, name: v.name })) });
  if (opts.checkArea && ev.outOfArea) {
    return new AppError('OUT_OF_DELIVERY_AREA', `${ev.restaurant.name} is in ${ev.restaurant.city}, but your delivery address is in ${profile.city}.`, { restaurant_city: ev.restaurant.city, profile_city: profile.city });
  }
  return null;
}

export function cartWarnings(ev: CartEval, profile: Profile): Warning[] {
  const w: Warning[] = [];
  if (ev.closed) w.push({ code: 'RESTAURANT_CLOSED', message: `${ev.restaurant.name} is closed.` });
  for (const v of ev.violations) w.push({ code: v.code, message: v.message });
  if (ev.outOfArea) w.push({ code: 'OUT_OF_DELIVERY_AREA', message: `${ev.restaurant.name} is in ${ev.restaurant.city}; your address is in ${profile.city}. This cart cannot be previewed or placed.` });
  if (ev.total > profile.budget) w.push({ code: 'OVER_BUDGET', message: `Total ₹${ev.total} is above your default budget of ₹${profile.budget}. Ask the user before continuing.` });
  return w;
}

export function toCartView(ctx: Ctx, profile: Profile, rows: CartRows | null, avoid: string[] = rows?.avoid ?? []): Cart {
  if (!rows) return { restaurant: null, items: [], total: 0, item_count: 0, eta_minutes: null, avoid_allergens: avoid, warnings: [] };
  const ev = evaluateCart(ctx, profile, rows);
  return {
    restaurant: { id: ev.restaurant.id, name: ev.restaurant.name, cuisine: ev.restaurant.cuisine, is_open: ev.restaurant.is_open },
    items: ev.lines.map(({ dish: _d, ...l }) => l),
    total: ev.total, item_count: ev.itemCount, eta_minutes: ev.eta, avoid_allergens: rows.avoid, warnings: cartWarnings(ev, profile),
  };
}

export async function viewCart(ctx: Ctx, userId: string): Promise<Cart> {
  const profile = await getProfile(ctx.db, userId);
  const rows = await loadCartRows(ctx.db, userId);
  return toCartView(ctx, profile, rows);
}

export interface AddInput {
  dish_id: string; quantity?: number; mode?: string; replace_cart?: boolean; avoid_allergens?: unknown;
  /** Swap: this dish leaves the cart in the same step. */
  replace_dish_id?: unknown;
}

export async function addToCart(ctx: Ctx, userId: string, input: AddInput): Promise<Cart> {
  const mode = (input.mode ?? 'add').toString().toLowerCase();
  if (mode !== 'add' && mode !== 'set') throw validation(`mode must be "add" or "set".`, { field: 'mode', allowed: ['add', 'set'] });
  let quantity = input.quantity ?? 1;
  const max = ctx.config.maxQuantity;
  if (!Number.isInteger(quantity) || quantity < (mode === 'set' ? 0 : 1) || quantity > max) {
    throw validation(`quantity must be a whole number from ${mode === 'set' ? 0 : 1} to ${max}.`, { field: 'quantity', max });
  }
  if (typeof input.dish_id !== 'string' || !input.dish_id) throw validation('dish_id is required.', { field: 'dish_id' });
  const newAvoid = normalizeAllergens(input.avoid_allergens, 'avoid_allergens');
  const dish = ctx.catalogue.dishes.get(input.dish_id.trim().toUpperCase());
  if (!dish) throw notFound(`Dish ${input.dish_id}`);

  const cart = await ctx.db.tx(async (q) => {
    await lockUser(q, userId);
    const profile = await getProfile(q, userId);
    const stored = await loadCartRows(q, userId);
    let rows = stored;
    if (input.replace_dish_id !== undefined && input.replace_dish_id !== null) {
      // One step, one transaction: either the swap happens completely or the cart stays as it was.
      const old = stored?.items.find((i) => i.dish_id === String(input.replace_dish_id).trim().toUpperCase());
      if (!stored || !old) throw validation(`replace_dish_id must be a dish that is in the cart${stored ? ` (${stored.items.map((i) => i.dish_id).join(', ')})` : ', and the cart is empty'}.`, { field: 'replace_dish_id' });
      if (input.quantity === undefined) quantity = old.quantity;
      rows = { ...stored, items: stored.items.filter((i) => i !== old) };
    }
    const sameRestaurant = !rows || !rows.items.length || rows.restaurantId === dish.restaurant_id;
    const removing = mode === 'set' && quantity === 0;

    // Start from the existing cart (or a replacement) and apply the change, then check the result as a whole.
    let items = rows && (sameRestaurant || !input.replace_cart) ? rows.items.map((i) => ({ ...i })) : [];
    const avoid = [...new Set([...(rows?.avoid ?? []), ...newAvoid])] as Allergen[];

    if (!removing && !sameRestaurant && !input.replace_cart) {
      const other = ctx.catalogue.restaurants.get(rows!.restaurantId)!;
      throw new AppError('DIFFERENT_RESTAURANT', `Your cart has items from ${other.name}. Set replace_cart to true to start a new cart from ${ctx.catalogue.restaurants.get(dish.restaurant_id)!.name}, or finish the current order first.`, { current_restaurant: { id: other.id, name: other.name } });
    }
    if (removing) {
      items = items.filter((i) => i.dish_id !== dish.id);
    } else {
      const existing = items.find((i) => i.dish_id === dish.id);
      const next = mode === 'set' ? quantity : (existing?.quantity ?? 0) + quantity;
      if (next > max) throw validation(`A cart line can hold at most ${max} of one dish.`, { field: 'quantity', max, in_cart: existing?.quantity ?? 0 });
      if (existing) existing.quantity = next; else items.push({ dish_id: dish.id, quantity: next });
    }

    if (items.length) {
      const restaurantId = ctx.catalogue.dishes.get(items[0]!.dish_id)!.restaurant_id;
      const probe: CartRows = { restaurantId, avoid, items };
      const ev = evaluateCart(ctx, profile, probe);
      // A removal is always allowed. Anything else must leave a fully safe, open cart.
      if (!removing) {
        const err = blockingError(ev, profile, { checkArea: false });
        if (err) throw err;
      } else if (newAvoid.length) {
        const err = blockingError(ev, profile, { checkArea: false });
        if (err) throw err;
      }
    }

    if (!items.length) {
      await q.query('DELETE FROM carts WHERE user_id=$1', [userId]);
      return toCartView(ctx, profile, null, []);
    }
    const restaurantId = ctx.catalogue.dishes.get(items[0]!.dish_id)!.restaurant_id;
    const now = ctx.now();
    if (stored && restaurantId !== stored.restaurantId) await q.query('DELETE FROM cart_items WHERE user_id=$1', [userId]);
    await q.query(
      `INSERT INTO carts (user_id,restaurant_id,avoid_allergens,updated_at) VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (user_id) DO UPDATE SET restaurant_id=EXCLUDED.restaurant_id, avoid_allergens=EXCLUDED.avoid_allergens, updated_at=EXCLUDED.updated_at`,
      [userId, restaurantId, JSON.stringify(avoid), now],
    );
    const keep = items.map((i) => i.dish_id);
    await q.query('DELETE FROM cart_items WHERE user_id=$1 AND NOT (dish_id = ANY($2::text[]))', [userId, keep]);
    for (const i of items) {
      await q.query(
        `INSERT INTO cart_items (user_id,dish_id,quantity,added_at) VALUES ($1,$2,$3,$4)
         ON CONFLICT (user_id,dish_id) DO UPDATE SET quantity=EXCLUDED.quantity`,
        [userId, i.dish_id, i.quantity, now],
      );
    }
    return toCartView(ctx, profile, { restaurantId, avoid, items }, avoid);
  });
  ctx.events.emit('cart', { userId });
  return cart;
}

export async function clearCart(ctx: Ctx, userId: string): Promise<Cart> {
  const profile = await ctx.db.tx(async (q) => {
    await lockUser(q, userId);
    await q.query('DELETE FROM carts WHERE user_id=$1', [userId]);
    return getProfile(q, userId);
  });
  ctx.events.emit('cart', { userId });
  return toCartView(ctx, profile, null, []);
}
