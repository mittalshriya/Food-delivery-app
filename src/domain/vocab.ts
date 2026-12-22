import { validation } from './errors.js';

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];
export const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const;
export type Allergen = (typeof ALLERGENS)[number];
export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;
export type City = (typeof CITIES)[number];

/** Default delivery point per city, used when a profile has no address coordinates. */
export const CITY_CENTRES: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const key = (v: string) => v.toLowerCase().replace(/[\s_\-.]+/g, '');

const DIET_SYNONYMS: Record<string, Diet> = {
  veg: 'veg', vegetarian: 'veg', veggie: 'veg', pureveg: 'veg', purevegetarian: 'veg', vegonly: 'veg',
  jain: 'jain', jainfood: 'jain',
  eggetarian: 'eggetarian', eggitarian: 'eggetarian', egg: 'eggetarian', vegwithegg: 'eggetarian', ovovegetarian: 'eggetarian', ovo: 'eggetarian',
  nonveg: 'nonveg', nonvegetarian: 'nonveg', nonvege: 'nonveg', meat: 'nonveg', meateater: 'nonveg', omnivore: 'nonveg', any: 'nonveg',
};

const ALLERGEN_SYNONYMS: Record<string, Allergen[]> = {
  dairy: ['dairy'], milk: ['dairy'], lactose: ['dairy'], milkproducts: ['dairy'], dairyproducts: ['dairy'],
  gluten: ['gluten'], wheat: ['gluten'],
  soy: ['soy'], soya: ['soy'], soybean: ['soy'], soybeans: ['soy'],
  peanut: ['peanut'], peanuts: ['peanut'], groundnut: ['peanut'], groundnuts: ['peanut'],
  treenut: ['tree_nut'], treenuts: ['tree_nut'], cashew: ['tree_nut'], cashews: ['tree_nut'], almond: ['tree_nut'], almonds: ['tree_nut'],
  walnut: ['tree_nut'], walnuts: ['tree_nut'], pistachio: ['tree_nut'], pistachios: ['tree_nut'], hazelnut: ['tree_nut'], hazelnuts: ['tree_nut'],
  nut: ['peanut', 'tree_nut'], nuts: ['peanut', 'tree_nut'], allnuts: ['peanut', 'tree_nut'],
  egg: ['egg'], eggs: ['egg'],
  moongfali: ['peanut'], mungfali: ['peanut'], moongphali: ['peanut'], mungphali: ['peanut'], singdana: ['peanut'],
  doodh: ['dairy'], dudh: ['dairy'], paneer: ['dairy'], cheese: ['dairy'], butter: ['dairy'], ghee: ['dairy'], dahi: ['dairy'], curd: ['dairy'],
  kaju: ['tree_nut'], badam: ['tree_nut'], akhrot: ['tree_nut'], pista: ['tree_nut'],
  anda: ['egg'], ande: ['egg'], jhinga: ['shellfish'], gehu: ['gluten'], maida: ['gluten'],
  shellfish: ['shellfish'], prawn: ['shellfish'], prawns: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'], lobster: ['shellfish'],
};

const CITY_SYNONYMS: Record<string, City> = {
  bengaluru: 'Bengaluru', bangalore: 'Bengaluru', blr: 'Bengaluru', bengalooru: 'Bengaluru',
  mumbai: 'Mumbai', bombay: 'Mumbai',
  delhi: 'Delhi', newdelhi: 'Delhi', delhincr: 'Delhi', ncr: 'Delhi',
  hyderabad: 'Hyderabad', hyd: 'Hyderabad',
  chennai: 'Chennai', madras: 'Chennai',
  pune: 'Pune', poona: 'Pune',
};

export function normalizeDiet(v: unknown, field = 'diet'): Diet {
  const d = typeof v === 'string' ? DIET_SYNONYMS[key(v)] : undefined;
  if (!d) throw validation(`Unknown diet ${JSON.stringify(v)}. Use one of: ${DIETS.join(', ')}.`, { field, allowed: DIETS });
  return d;
}

export function normalizeCity(v: unknown, field = 'city'): City {
  const c = typeof v === 'string' ? CITY_SYNONYMS[key(v)] : undefined;
  if (!c) throw validation(`Unknown city ${JSON.stringify(v)}. Use one of: ${CITIES.join(', ')}.`, { field, allowed: CITIES });
  return c;
}

/** Accepts an array of strings, or one string that may hold several values ("peanut, dairy"). Never drops a value silently. */
export function normalizeAllergens(v: unknown, field = 'allergens'): Allergen[] {
  if (v === undefined || v === null || v === '') return [];
  const raw = Array.isArray(v) ? v : [v];
  const out = new Set<Allergen>();
  const bad: unknown[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') { bad.push(item); continue; }
    for (const part of item.split(/[,;/&]|\band\b/i).map((s) => s.trim()).filter(Boolean)) {
      const hit = ALLERGEN_SYNONYMS[key(part)];
      if (hit) hit.forEach((a) => out.add(a));
      else bad.push(part);
    }
  }
  if (bad.length) {
    throw validation(
      `Unknown allergen ${bad.map((b) => JSON.stringify(b)).join(', ')}. Use any of: ${ALLERGENS.join(', ')} ("nuts" means peanut and tree_nut).`,
      { field, invalid: bad, allowed: ALLERGENS },
    );
  }
  return ALLERGENS.filter((a) => out.has(a));
}

/** Canonical allergens for one word (case-insensitive, synonyms and plurals). Empty when the word is not an allergen term. */
export function allergenWords(word: string): Allergen[] {
  return ALLERGEN_SYNONYMS[key(word)] ?? [];
}

/** Address for display and orders: the saved address with the city appended unless it already names it. */
export function displayAddress(address: string, city: string): string {
  const a = address.trim();
  if (!a) return city;
  return a.toLowerCase().includes(city.toLowerCase()) ? a : `${a}, ${city}`;
}

export function cityList() {
  return CITIES.map((name) => ({ name, ...CITY_CENTRES[name] }));
}
