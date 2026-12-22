import type { Allergen, Diet } from './vocab.js';

export interface DishLike {
  id: string; name: string; veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean; allergens: string[];
}

export function dietAllows(diet: Diet, dish: DishLike): boolean {
  switch (diet) {
    case 'veg': return dish.veg_type === 'veg';
    case 'jain': return dish.veg_type === 'veg' && dish.jain_friendly;
    case 'eggetarian': return dish.veg_type === 'veg' || dish.veg_type === 'egg';
    case 'nonveg': return true;
  }
}

export function dietReason(diet: Diet, dish: DishLike): string {
  if (diet === 'jain' && dish.veg_type === 'veg') return `${dish.name} is not Jain-friendly.`;
  const what = dish.veg_type === 'nonveg' ? 'non-vegetarian' : dish.veg_type === 'egg' ? 'contains egg' : 'not allowed';
  return `${dish.name} is ${what}, which does not fit a ${diet} diet.`;
}

export function allergenHits(restricted: Iterable<string>, dish: DishLike): string[] {
  const set = new Set(restricted);
  return dish.allergens.filter((a) => set.has(a));
}

export interface Restrictions { diet: Diet; allergens: Allergen[]; avoid: Allergen[] }

export const effectiveAllergens = (r: { allergens: string[]; avoid: string[] }) => [...new Set([...r.allergens, ...r.avoid])];

export interface Violation { code: 'DIET_CONFLICT' | 'ALLERGEN_CONFLICT'; dish_id: string; name: string; message: string; allergens?: string[] }

export function violations(r: Restrictions, dishes: DishLike[]): Violation[] {
  const all = effectiveAllergens({ allergens: r.allergens, avoid: r.avoid });
  const out: Violation[] = [];
  for (const d of dishes) {
    if (!dietAllows(r.diet, d)) out.push({ code: 'DIET_CONFLICT', dish_id: d.id, name: d.name, message: dietReason(r.diet, d) });
    const hits = allergenHits(all, d);
    if (hits.length) out.push({ code: 'ALLERGEN_CONFLICT', dish_id: d.id, name: d.name, allergens: hits, message: `${d.name} contains ${hits.join(', ')}.` });
  }
  return out;
}
