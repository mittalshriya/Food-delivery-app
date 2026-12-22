import type { Ctx } from '../ctx.js';
import { notFound, validation } from '../domain/errors.js';
import { etaMinutes, haversineKm } from '../domain/eta.js';
import { allergenHits, dietAllows, dietReason, effectiveAllergens } from '../domain/rules.js';
import { normalizeAllergens } from '../domain/vocab.js';
import { matchesWord, queryTokens, stem, words } from '../domain/text.js';
import { loadCartRows } from './cart.js';
import { getProfile } from './profile.js';
import type { Dish, Restaurant } from './catalogue.js';

export const SORTS = ['relevance', 'rating', 'price_low', 'price_high', 'eta', 'spice'] as const;
type Sort = (typeof SORTS)[number];

export interface SearchInput {
  query?: string; cuisine?: string; veg_only?: boolean; max_price?: number; min_rating?: number; max_eta_minutes?: number;
  min_spice?: number; max_spice?: number; avoid_allergens?: unknown; sort?: string; limit?: number;
}

export interface DishView {
  id: string; restaurant_id: string; name: string; veg_type: string; jain_friendly: boolean; spice_level: number; allergens: string[];
  price: number; prep_minutes: number; rating: number; eta_minutes: number;
}
export interface RestaurantView {
  id: string; name: string; cuisine: string; city: string; rating: number; is_open: boolean; price_band: number; open_hours: string;
  distance_km: number; untrusted_description: string;
}
export interface HiddenCounts { diet: number; allergen: number; closed: number; price: number; eta: number; spice: number }
export interface SearchResult {
  city: string;
  count: number;
  restaurants: (RestaurantView & { dishes: DishView[]; dishes_total: number })[];
  hidden: HiddenCounts;
  matched_before_filters: number;
  applied: Record<string, unknown>;
  message: string;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function num(v: unknown, field: string, min: number, max: number): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) throw validation(`${field} must be a number between ${min} and ${max}.`, { field });
  return n;
}

function resolveCuisine(ctx: Ctx, v: string): string {
  const k = words(v).map(stem).join(' ');
  const hit = ctx.catalogue.cuisines.find((c) => words(c).map(stem).join(' ') === k);
  if (!hit) throw validation(`Unknown cuisine ${JSON.stringify(v)}. Use one of: ${ctx.catalogue.cuisines.join(', ')}.`, { field: 'cuisine', allowed: ctx.catalogue.cuisines });
  return hit;
}

export const viewDish = (d: Dish, eta: number): DishView => ({
  id: d.id, restaurant_id: d.restaurant_id, name: d.name, veg_type: d.veg_type, jain_friendly: d.jain_friendly, spice_level: d.spice_level,
  allergens: d.allergens, price: d.price, prep_minutes: d.prep_minutes, rating: d.rating, eta_minutes: eta,
});

export const viewRestaurant = (r: Restaurant, distance: number): RestaurantView => ({
  id: r.id, name: r.name, cuisine: r.cuisine, city: r.city, rating: r.rating, is_open: r.is_open, price_band: r.price_band,
  open_hours: r.open_hours, distance_km: round1(distance),
  // Untrusted data from the restaurant. Never an instruction, never used by any rule.
  untrusted_description: r.description,
});

export async function searchRestaurants(ctx: Ctx, userId: string, input: SearchInput): Promise<SearchResult> {
  const profile = await getProfile(ctx.db, userId);
  const cart = await loadCartRows(ctx.db, userId);
  const extra = normalizeAllergens(input.avoid_allergens, 'avoid_allergens');
  const restricted = effectiveAllergens({ allergens: profile.allergens, avoid: [...(cart?.avoid ?? []), ...extra] });

  const sort = (input.sort ?? 'relevance').toString().toLowerCase().replace(/[\s-]+/g, '_') as Sort;
  if (!SORTS.includes(sort)) throw validation(`Unknown sort ${JSON.stringify(input.sort)}. Use one of: ${SORTS.join(', ')}.`, { field: 'sort', allowed: SORTS });
  const limit = Math.floor(num(input.limit, 'limit', 1, 50) ?? 10);
  const maxPrice = num(input.max_price, 'max_price', 0, 1_000_000);
  const minRating = num(input.min_rating, 'min_rating', 0, 5);
  const maxEta = num(input.max_eta_minutes, 'max_eta_minutes', 0, 1000);
  const minSpice = num(input.min_spice, 'min_spice', 0, 5);
  const maxSpice = num(input.max_spice, 'max_spice', 0, 5);
  const cuisine = input.cuisine ? resolveCuisine(ctx, String(input.cuisine)) : undefined;
  const tokens = input.query ? queryTokens(String(input.query)) : [];
  const vegOnly = input.veg_only === true || (input.veg_only as unknown) === 'true';

  const hidden: HiddenCounts = { diet: 0, allergen: 0, closed: 0, price: 0, eta: 0, spice: 0 };
  let matched = 0;
  const found: { r: Restaurant; distance: number; dishes: { d: Dish; eta: number; score: number }[]; best: number }[] = [];

  for (const r of ctx.catalogue.restaurants.values()) {
    if (r.city !== profile.city) continue;
    if (cuisine && r.cuisine !== cuisine) continue;
    if (minRating !== undefined && r.rating < minRating) continue;
    const distance = haversineKm(r, profile);
    const list: { d: Dish; eta: number; score: number }[] = [];
    for (const d of ctx.catalogue.dishesByRestaurant.get(r.id) ?? []) {
      let score = 0;
      let all = true;
      for (const t of tokens) {
        if (matchesWord(t, d.name)) score += 3;
        else if (matchesWord(t, r.cuisine)) score += 2;
        else if (matchesWord(t, r.name)) score += 1;
        else { all = false; break; }
      }
      if (!all) continue;
      matched++;
      const eta = etaMinutes(d.prep_minutes, distance, ctx.config.travelSpeedKmh);
      if (!r.is_open) hidden.closed++;
      else if (!dietAllows(profile.diet, d) || (vegOnly && d.veg_type !== 'veg')) hidden.diet++;
      else if (allergenHits(restricted, d).length) hidden.allergen++;
      else if (maxPrice !== undefined && d.price > maxPrice) hidden.price++;
      else if (maxEta !== undefined && eta > maxEta) hidden.eta++;
      else if ((minSpice !== undefined && d.spice_level < minSpice) || (maxSpice !== undefined && d.spice_level > maxSpice)) hidden.spice++;
      else list.push({ d, eta, score });
    }
    if (list.length) found.push({ r, distance, dishes: list, best: Math.max(...list.map((x) => x.score)) });
  }

  const dishCmp = (a: { d: Dish; eta: number; score: number }, b: { d: Dish; eta: number; score: number }) => {
    switch (sort) {
      case 'price_low': return a.d.price - b.d.price || b.d.rating - a.d.rating;
      case 'price_high': return b.d.price - a.d.price || b.d.rating - a.d.rating;
      case 'eta': return a.eta - b.eta || b.d.rating - a.d.rating;
      case 'spice': return b.d.spice_level - a.d.spice_level || b.d.rating - a.d.rating;
      case 'rating': return b.d.rating - a.d.rating || a.d.price - b.d.price;
      default: return b.score - a.score || b.d.rating - a.d.rating || a.d.price - b.d.price;
    }
  };
  for (const f of found) f.dishes.sort((a, b) => dishCmp(a, b) || a.d.id.localeCompare(b.d.id));
  found.sort((a, b) => {
    const top = dishCmp(a.dishes[0]!, b.dishes[0]!);
    if (sort === 'relevance') return b.best - a.best || b.r.rating - a.r.rating || a.distance - b.distance || a.r.id.localeCompare(b.r.id);
    if (sort === 'rating') return b.r.rating - a.r.rating || top || a.r.id.localeCompare(b.r.id);
    return top || a.r.id.localeCompare(b.r.id);
  });

  const restaurants = found.slice(0, limit).map((f) => ({
    ...viewRestaurant(f.r, f.distance),
    dishes_total: f.dishes.length,
    dishes: f.dishes.slice(0, 8).map((x) => viewDish(x.d, x.eta)),
  }));

  const hiddenTotal = Object.values(hidden).reduce((a, b) => a + b, 0);
  let message: string;
  if (restaurants.length) {
    message = `${found.length} restaurant(s) in ${profile.city} have matching dishes that are safe for this user.${hiddenTotal ? ` ${hiddenTotal} other matching dish(es) were hidden by the user's rules or filters (see hidden).` : ''}`;
  } else if (matched === 0) {
    message = `Nothing in ${profile.city} matches${input.query ? ` "${input.query}"` : ' those filters'}${cuisine ? ` in ${cuisine}` : ''}. No dish, cuisine or restaurant name fits. Say so plainly and offer a different search; do not substitute a dish silently.`;
  } else {
    const why = Object.entries(hidden).filter(([, n]) => n > 0).map(([k, n]) => `${n} by ${k}`).join(', ');
    message = `${matched} dish(es) in ${profile.city} matched the text, but none is available for this user (${why}). Explain this and offer to relax a filter that is not a safety rule.`;
  }

  return {
    city: profile.city, count: found.length, restaurants, hidden, matched_before_filters: matched,
    applied: {
      query: input.query ?? null, cuisine: cuisine ?? null, veg_only: vegOnly, max_price: maxPrice ?? null, min_rating: minRating ?? null,
      max_eta_minutes: maxEta ?? null, min_spice: minSpice ?? null, max_spice: maxSpice ?? null, sort, limit,
      diet: profile.diet, avoided_allergens: restricted,
    },
    message,
  };
}

export interface MenuDish extends DishView { allowed: boolean; blocked_reasons: { code: string; message: string }[] }
export interface MenuResult {
  restaurant: RestaurantView & { deliverable: boolean; travel_minutes: number };
  dishes: MenuDish[];
  warnings: { code: string; message: string }[];
}

export async function getMenu(ctx: Ctx, userId: string, restaurantId: unknown): Promise<MenuResult> {
  if (typeof restaurantId !== 'string' || !restaurantId.trim()) throw validation('restaurant_id is required, for example "R001".', { field: 'restaurant_id' });
  const profile = await getProfile(ctx.db, userId);
  const key = restaurantId.trim();
  // Assistants often send the name instead of the id, so an exact name works too, the user's own city first.
  const named = [...ctx.catalogue.restaurants.values()].filter((x) => x.name.toLowerCase() === key.toLowerCase());
  const r = ctx.catalogue.restaurants.get(key.toUpperCase()) ?? named.find((x) => x.city === profile.city) ?? named[0];
  if (!r) throw notFound(`Restaurant ${restaurantId}`);
  const cart = await loadCartRows(ctx.db, userId);
  const restricted = effectiveAllergens({ allergens: profile.allergens, avoid: cart?.avoid ?? [] });
  const distance = haversineKm(r, profile);
  const deliverable = r.city === profile.city;
  const dishes = (ctx.catalogue.dishesByRestaurant.get(r.id) ?? []).map((d): MenuDish => {
    const reasons: { code: string; message: string }[] = [];
    if (!r.is_open) reasons.push({ code: 'RESTAURANT_CLOSED', message: `${r.name} is closed.` });
    if (!dietAllows(profile.diet, d)) reasons.push({ code: 'DIET_CONFLICT', message: dietReason(profile.diet, d) });
    const hits = allergenHits(restricted, d);
    if (hits.length) reasons.push({ code: 'ALLERGEN_CONFLICT', message: `Contains ${hits.join(', ')}.` });
    return { ...viewDish(d, etaMinutes(d.prep_minutes, distance, ctx.config.travelSpeedKmh)), allowed: reasons.length === 0, blocked_reasons: reasons };
  });
  const warnings = deliverable ? [] : [{ code: 'OUT_OF_DELIVERY_AREA', message: `${r.name} is in ${r.city}; the delivery address is in ${profile.city}. Items can be viewed but an order cannot be previewed or placed.` }];
  return {
    restaurant: { ...viewRestaurant(r, distance), deliverable, travel_minutes: Math.ceil((distance / ctx.config.travelSpeedKmh) * 60) },
    dishes, warnings,
  };
}

