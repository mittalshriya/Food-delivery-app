import { describe, expect, it } from 'vitest';
import { etaMinutes, haversineKm } from '../../src/domain/eta.js';
import { fingerprint } from '../../src/domain/fingerprint.js';
import { allergenHits, dietAllows, violations } from '../../src/domain/rules.js';
import { matchesWord, queryTokens, stem } from '../../src/domain/text.js';
import { normalizeAllergens, normalizeCity, normalizeDiet } from '../../src/domain/vocab.js';
import { AppError } from '../../src/domain/errors.js';

const dish = (over: Record<string, unknown> = {}) => ({ id: 'D1', name: 'Test', veg_type: 'veg' as const, jain_friendly: false, allergens: [] as string[], ...over });

describe('diet rules', () => {
  it('veg allows only veg', () => {
    expect(dietAllows('veg', dish())).toBe(true);
    expect(dietAllows('veg', dish({ veg_type: 'egg' }))).toBe(false);
    expect(dietAllows('veg', dish({ veg_type: 'nonveg' }))).toBe(false);
  });
  it('jain needs veg and jain_friendly', () => {
    expect(dietAllows('jain', dish({ jain_friendly: true }))).toBe(true);
    expect(dietAllows('jain', dish({ jain_friendly: false }))).toBe(false);
    expect(dietAllows('jain', dish({ veg_type: 'egg', jain_friendly: true }))).toBe(false);
  });
  it('eggetarian allows veg and egg, not nonveg', () => {
    expect(dietAllows('eggetarian', dish({ veg_type: 'egg' }))).toBe(true);
    expect(dietAllows('eggetarian', dish({ veg_type: 'nonveg' }))).toBe(false);
  });
  it('nonveg allows all', () => {
    for (const v of ['veg', 'egg', 'nonveg'] as const) expect(dietAllows('nonveg', dish({ veg_type: v }))).toBe(true);
  });
});

describe('allergen rules', () => {
  it('any overlap blocks', () => {
    expect(allergenHits(['peanut'], dish({ allergens: ['gluten', 'peanut'] }))).toEqual(['peanut']);
    expect(allergenHits(['soy'], dish({ allergens: ['gluten'] }))).toEqual([]);
  });
  it('violations combine profile and per-cart allergens', () => {
    const v = violations({ diet: 'nonveg', allergens: ['soy'], avoid: ['dairy'] }, [dish({ allergens: ['dairy'] }), dish({ id: 'D2', allergens: ['soy'] }), dish({ id: 'D3' })]);
    expect(v.map((x) => x.dish_id)).toEqual(['D1', 'D2']);
  });
});

describe('vocabulary', () => {
  it('maps diet synonyms case-insensitively', () => {
    for (const [i, o] of [['Non-Veg', 'nonveg'], ['vegetarian', 'veg'], ['NON VEG', 'nonveg'], ['Jain', 'jain'], ['eggetarian', 'eggetarian']] as const) expect(normalizeDiet(i)).toBe(o);
  });
  it('maps city synonyms', () => {
    for (const [i, o] of [['Bangalore', 'Bengaluru'], ['new delhi', 'Delhi'], ['BOMBAY', 'Mumbai'], ['hyderabad', 'Hyderabad']] as const) expect(normalizeCity(i)).toBe(o);
  });
  it('expands nuts to peanut and tree_nut', () => {
    expect(normalizeAllergens(['nuts'])).toEqual(['peanut', 'tree_nut']);
    expect(normalizeAllergens(['Peanuts', 'Milk', 'Tree Nuts'])).toEqual(['dairy', 'peanut', 'tree_nut']);
    expect(normalizeAllergens('peanut, soya')).toEqual(['soy', 'peanut']);
    expect(normalizeAllergens(undefined)).toEqual([]);
  });
  it('rejects unknown values with the allowed list, never drops them', () => {
    for (const fn of [() => normalizeAllergens(['peanut', 'kryptonite']), () => normalizeDiet('keto'), () => normalizeCity('Atlantis')]) {
      try { fn(); expect.unreachable(); } catch (e) {
        expect(e).toBeInstanceOf(AppError);
        expect((e as AppError).code).toBe('VALIDATION');
        expect((e as AppError).details).toHaveProperty('allowed');
      }
    }
    expect(() => normalizeAllergens([42 as never])).toThrow();
  });
});

describe('eta', () => {
  it('rounds prep plus travel up', () => {
    expect(etaMinutes(10, 0, 25)).toBe(10);
    expect(etaMinutes(10, 5, 25)).toBe(22); // 12 min travel
    expect(etaMinutes(10, 0.1, 25)).toBe(11);
  });
  it('haversine is roughly right', () => {
    expect(haversineKm({ lat: 12.9716, lng: 77.5946 }, { lat: 13.0827, lng: 80.2707 })).toBeGreaterThan(280);
    expect(haversineKm({ lat: 1, lng: 1 }, { lat: 1, lng: 1 })).toBe(0);
  });
});

describe('text matching', () => {
  it('handles plurals and case', () => {
    expect(stem('biryanis')).toBe('biryani');
    expect(stem('desserts')).toBe('dessert');
    expect(stem('dosas')).toBe('dosa');
    expect(queryTokens('Spicy BIRYANIS, please')).toEqual(['spicy', 'biryani']);
    expect(matchesWord('biryani', 'Hyderabadi Chicken Biryani')).toBe(true);
    expect(matchesWord('dessert', 'Desserts')).toBe(true);
    expect(matchesWord('pizza', 'Paneer Tikka')).toBe(false);
  });
});

describe('fingerprint', () => {
  const base = { userId: 'u', restaurantId: 'R1', items: [{ dish_id: 'D1', quantity: 2, unit_price: 100 }, { dish_id: 'D2', quantity: 1, unit_price: 50 }], address: 'a', lat: 1, lng: 2, diet: 'veg', allergens: ['soy'], avoid: [], total: 250 };
  it('is stable regardless of item order', () => {
    expect(fingerprint(base)).toBe(fingerprint({ ...base, items: [...base.items].reverse() }));
  });
  it.each([
    ['quantity', { items: [{ dish_id: 'D1', quantity: 3, unit_price: 100 }, base.items[1]!] }],
    ['address', { address: 'b' }], ['diet', { diet: 'jain' }], ['allergens', { allergens: ['soy', 'egg'] }], ['avoid', { avoid: ['dairy'] }], ['user', { userId: 'v' }], ['price', { total: 251 }],
  ])('changes with %s', (_n, patch) => {
    expect(fingerprint({ ...base, ...patch })).not.toBe(fingerprint(base));
  });
});
