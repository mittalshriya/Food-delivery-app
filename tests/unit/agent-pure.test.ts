import { describe, expect, it } from 'vitest';
import { isClearYes } from '../../src/agent/yes.js';
import { extractAllergens, extractLimit } from '../../src/agent/stated.js';
import { NO_ORDER_NOTE, TextGate, claimsOrderPlaced } from '../../src/agent/guard.js';
import { costUsd } from '../../src/agent/prices.js';
import { displayAddress } from '../../src/domain/vocab.js';

describe('isClearYes', () => {
  it.each([
    'yes', 'Yes', 'YES!', 'yes, place the order', 'yes please', 'yeah', 'ok', 'okay sure', 'sure', 'confirm', 'confirmed', 'place it', 'place the order', 'go ahead',
    'haan', 'Haan ji kar do', 'haan', 'theek hai order karo', 'theek hai', 'bilkul', 'ok place it', 'yes, go ahead', '👍', 'proceed',
  ])('accepts %j', (m) => expect(isClearYes(m)).toBe(true));

  it.each([
    'yes but make it two', 'haan par abhi mat karo', 'no', 'not yet', 'ruko', 'yes?', 'is it confirmed', 'yes, and add a coke', "don't place it", 'dont order',
    'order biryani', 'order a biryani for two', 'I want paneer', 'make it two', 'yes make it spicy', 'no thanks', 'nahi', 'wait', 'cancel', 'hmm ok', 'yes if it is under 300',
    '', '   ', 'confirm?', 'what is the total', 'yes\nno', 'sure but later', 'haan lekin ruko', 'ok change the dish', 'yes and remove the rice', 'order', 'the', 'do it later',
    'yes yes yes yes yes yes yes yes yes', 'abhi nahi', 'mat karo', 'kar do', 'do kar do', 'karo', 'ek aur kar do', 'kya yeh confirm hai',
  ])('rejects %j', (m) => expect(isClearYes(m)).toBe(false));

  it('fails closed on non-strings and very long text', () => {
    expect(isClearYes(undefined as never)).toBe(false);
    expect(isClearYes(null as never)).toBe(false);
    expect(isClearYes(`yes ${'please '.repeat(20)}`)).toBe(false);
  });
});

describe('stated limits and allergens', () => {
  it.each([
    ['order something spicy under 300 that arrives in 30 minutes', 300],
    ['biryani below ₹250', 250],
    ['within Rs. 1,200', 1200],
    ['300 ke andar kuch spicy', 300],
    ['₹400 tak chalega', 400],
    ['max 500', 500],
    ['budget of 350', 350],
    ['raise the limit to 450', 450],
  ])('reads a limit from %j', (m, n) => expect(extractLimit(m as string)).toBe(n));

  it.each(['arrive under 30 minutes', 'for 2 people', 'a dosa please', 'under 5 km', 'within 20 mins'])('reads no limit from %j', (m) => expect(extractLimit(m)).toBeNull());

  it.each([
    ['no peanuts please', ['peanut']],
    ['I am allergic to nuts', ['peanut', 'tree_nut']],
    ['without dairy', ['dairy']],
    ['gluten free', ['gluten']],
    ['mujhe peanut se allergy hai', ['peanut']],
    ['no soy and no shellfish', ['soy', 'shellfish']],
    ['bina milk ke', ['dairy']],
    ['avoid tree nuts', ['tree_nut']],
  ])('reads allergens from %j', (m, a) => expect(extractAllergens(m as string).sort()).toEqual([...(a as string[])].sort()));

  it.each(['I want a peanut chikki', 'order biryani', 'extra cheese'])('adds no restriction for %j', (m) => expect(extractAllergens(m)).toEqual([]));
});

describe('order-claim backstop', () => {
  it.each([
    'Your order has been placed!', 'I have placed your order.', 'Order placed.', 'Done, order confirmed.', 'Aapka order place ho gaya.', 'Order kar diya!', 'Your food is on its way.', "I've ordered it for you.",
  ])('flags %j', (s) => expect(claimsOrderPlaced(s)).toBe(true));

  it.each([
    'Shall I place the order?', 'Nothing has been ordered yet.', 'Your order has not been placed.', "I haven't placed it yet.", 'Once you confirm, I will place it.', 'Total is ₹299, ETA 35 min.', 'Order abhi nahi hua hai.',
    'Do you want me to order this?',
  ])('lets %j through', (s) => expect(claimsOrderPlaced(s)).toBe(false));

  it('replaces a false claim, streamed in small pieces, and keeps honest sentences', () => {
    const g = new TextGate(() => false);
    let out = '';
    for (const piece of 'Great choice. Your order has been placed! The total is ₹299.50 today. Anything else?'.match(/.{1,5}/g)!) out += g.push(piece);
    out += g.flush();
    expect(out).toContain('Great choice.');
    expect(out).toContain(NO_ORDER_NOTE);
    expect(out).not.toMatch(/has been placed/);
    expect(out).toContain('₹299.50');
    expect(g.replaced).toBe(true);
  });

  it('allows the claim once an order was really placed', () => {
    const g = new TextGate(() => true);
    expect(g.push('Your order has been placed! ') + g.flush()).toContain('has been placed');
  });
});

describe('cost table', () => {
  const before = Date.UTC(2026, 11, 21);
  const after = Date.UTC(2027, 0, 5);
  it('uses the promotional price until the end of 2026', () => {
    expect(costUsd('gemini-3.8-flash', 1_000_000, 1_000_000, before)).toBeCloseTo(4.5);
    expect(costUsd('gemini-3.6-flash', 1_000_000, 0, Date.UTC(2026, 11, 31, 23, 59))).toBeCloseTo(0.75);
    expect(costUsd('gemini-3.8-flash', 1_000_000, 1_000_000, after)).toBeCloseTo(9);
  });
  it('lite models have one price', () => {
    expect(costUsd('gemini-3.5-flash-lite', 1_000_000, 1_000_000, before)).toBeCloseTo(2.8);
    expect(costUsd('gemini-3.1-flash-lite', 1_000_000, 1_000_000, after)).toBeCloseTo(1.75);
  });
  it('unknown model is null, not 0', () => {
    expect(costUsd('mystery', 10, 10, before)).toBeNull();
  });
});

describe('display address', () => {
  it('appends the city only when missing', () => {
    expect(displayAddress('12 MG Road', 'Bengaluru')).toBe('12 MG Road, Bengaluru');
    expect(displayAddress('12 MG Road, Bengaluru', 'Bengaluru')).toBe('12 MG Road, Bengaluru');
    expect(displayAddress('12 mg road, BENGALURU 560001', 'Bengaluru')).toBe('12 mg road, BENGALURU 560001');
    expect(displayAddress('', 'Pune')).toBe('Pune');
  });
});
