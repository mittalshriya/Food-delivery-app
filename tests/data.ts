import { readFileSync } from 'node:fs';
import type { SeedDish, SeedRestaurant } from '../src/db/seed.js';

const load = <T>(f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8')) as T;
export const dishes = load<SeedDish[]>('dishes.json');
export const restaurants = load<SeedRestaurant[]>('restaurants.json');
export const rById = new Map(restaurants.map((r) => [r.id, r]));
export const pick = (p: (d: SeedDish, r: SeedRestaurant) => boolean) => {
  const d = dishes.find((x) => p(x, rById.get(x.restaurant_id)!));
  if (!d) throw new Error('no dish fits');
  return d;
};
/** A plain, open, veg, allergen-free dish in a city. */
export const plain = (city: string, skip: string[] = []) =>
  pick((d, r) => r.city === city && r.is_open && d.veg_type === 'veg' && !d.allergens.length && d.price < 400 && !skip.includes(d.restaurant_id));
