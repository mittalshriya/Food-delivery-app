import type { Ctx } from '../ctx.js';
import { allergenHits, dietAllows, dietReason } from '../domain/rules.js';
import { getProfile } from './profile.js';

/** How many orders from one place make a habit. One order is not a "usual". */
const MIN_ORDERS = 2;
const LOOK_BACK = 50;

export interface UsualItem { dish_id: string; name: string; quantity: number; unit_price: number }
export interface Usual {
  restaurant: { id: string; name: string };
  /** What can be ordered right now. Empty when `blocked` explains everything. */
  items: UsualItem[];
  /** One plain sentence for each usual dish that cannot be ordered now. */
  blocked: string[];
  total: number;
  times: number;
}

const mostCommon = (ns: number[]): number => {
  const count = new Map<number, number>();
  for (const n of ns) count.set(n, (count.get(n) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
};

/**
 * What this user usually orders: their most frequent restaurant (the more recent one on a tie), and the dishes in at
 * least half of those orders. Worked out from stored orders each time, so nothing extra is remembered about anyone.
 * Cancelled orders do not count. Today's rules decide what is still allowed, not the rules of the day it was ordered.
 */
export async function getUsual(ctx: Ctx, userId: string): Promise<Usual | null> {
  const orders = (await ctx.db.query<{ id: string; restaurant_id: string }>(
    `SELECT id,restaurant_id FROM orders WHERE user_id=$1 AND status<>'CANCELLED' ORDER BY placed_at DESC, id DESC LIMIT ${LOOK_BACK}`, [userId],
  )).rows;
  const byPlace = new Map<string, string[]>(); // newest place first, because the rows are
  for (const o of orders) byPlace.set(o.restaurant_id, [...(byPlace.get(o.restaurant_id) ?? []), o.id]);
  let place: string | undefined;
  for (const [id, list] of byPlace) if (list.length >= MIN_ORDERS && list.length > (place ? byPlace.get(place)!.length : 0)) place = id;
  const restaurant = place ? ctx.catalogue.restaurants.get(place) : undefined;
  if (!restaurant) return null;

  const ids = byPlace.get(restaurant.id)!;
  const rows = (await ctx.db.query<{ dish_id: string; quantity: number }>('SELECT dish_id,quantity FROM order_items WHERE order_id = ANY($1::text[])', [ids])).rows;
  const quantities = new Map<string, number[]>();
  for (const r of rows) quantities.set(r.dish_id, [...(quantities.get(r.dish_id) ?? []), r.quantity]);
  const usual = [...quantities].filter(([, q]) => q.length >= MIN_ORDERS && q.length * 2 >= ids.length);
  if (!usual.length) return null;

  const profile = await getProfile(ctx.db, userId);
  const items: UsualItem[] = [];
  const blocked: Usual['blocked'] = [];
  for (const [dishId, q] of usual) {
    const dish = ctx.catalogue.dishes.get(dishId);
    if (!dish) continue;
    const hits = allergenHits(new Set(profile.allergens), dish);
    const reason = restaurant.city !== profile.city ? `${restaurant.name} does not deliver to ${profile.city}.`
      : !restaurant.is_open ? `${restaurant.name} is closed right now.`
        : !dietAllows(profile.diet, dish) ? dietReason(profile.diet, dish)
          : hits.length ? `${dish.name} contains ${hits.join(', ').replace('tree_nut', 'tree nuts')}.` : null;
    if (reason) { if (!blocked.includes(reason)) blocked.push(reason); }
    else items.push({ dish_id: dish.id, name: dish.name, quantity: mostCommon(q), unit_price: dish.price });
  }
  return { restaurant: { id: restaurant.id, name: restaurant.name }, items, blocked, total: items.reduce((s, i) => s + i.quantity * i.unit_price, 0), times: ids.length };
}

/** "my usual", "order my usual please", "mera usual mangwa do". Anything more specific goes to the model. */
export function asksForUsual(text: string): boolean {
  const t = text.toLowerCase().replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim();
  return /^(?:(?:please )?(?:order|get|add|give me|get me|i want|i'll have|i will have) )?(?:my|the|mera) usual(?: order)?(?: (?:please|mangwa do|mangwao|de do|order kar do|chahiye))?$/.test(t);
}
