import { describe, expect, it } from 'vitest';
import { isClearYes } from '../../src/agent/yes.js';
import { claimsOrderPlaced } from '../../src/agent/guard.js';
import { extractAllergens, extractLimit } from '../../src/agent/stated.js';

describe('yes detection fails closed', () => {
  it.each(['yes', 'Yes, place the order', 'haan', 'haan ji kar do', 'haan order kar do', 'theek hai order karo', 'go ahead', 'ok', 'confirm', 'yes do it', 'yes please', 'YES!!', 'yes, I confirm the amount', 'I confirm', 'yes, confirm the total'])('yes: %s', (s) => expect(isClearYes(s)).toBe(true));
  it.each([
    'haan do kar do', 'haan do', 'ok do', 'yes 2', 'yes two', 'ok thanks', 'okay thank you', 'yes but cheaper', 'haan par ek aur', 'yes to the biryani, no to the raita',
    'yes, to a different address', 'order biryani', 'sure, what else is there', 'yes tomorrow', 'yes?', 'yess maybe', 'haan nahi', 'confirm the address first', 'ok cancel', '', 'place', 'yes, what is the total', 'I confirm nothing', 'the total', 'yes if the total is under 2000',
  ])('not yes: %s', (s) => expect(isClearYes(s)).toBe(false));
});

describe('false order claims', () => {
  it.each([
    'Your order is placed and will arrive in 30 minutes.', 'Order placed!', "I've placed your order, you can track it now.", 'Your order has been placed. ', 'Done, your order is confirmed.',
    'Your food is on its way and should reach you soon.', 'Aapka order place ho gaya hai.', 'Your order is placed, tell me if you need anything else.',
  ])('caught: %s', (s) => expect(claimsOrderPlaced(s)).toBe(true));
  it.each([
    'Nothing has been ordered yet.', "Your order hasn't been placed yet.", 'Your order has not been placed.', 'Shall I place the order?', 'Once your order is placed, you can track it.',
    'The order is placed only after you confirm.', 'Say yes and I will place it.', 'Abhi tak order place nahi hua hai.', 'No order was placed just now.',
  ])('allowed: %s', (s) => expect(claimsOrderPlaced(s)).toBe(false));
});

describe('stated limits', () => {
  it.each([
    ['spicy under 300 that arrives in 30 minutes', 300], ['300 ke andar kuch teekha', 300], ['under ₹1,500 please', 1500], ['I have exactly 250 rupees', 250],
    ['within 120 minutes', null], ['under 45 min', null], ['in 30 minutes', null], ['order 10 paneer biryanis', null], ['sirf 200 rupaye hain', 200], ['200 se kam', 200],
  ] as const)('%s -> %s', (s, n) => expect(extractLimit(s)).toBe(n));
});

describe('stated allergens', () => {
  it.each([
    ['moongfali bilkul nahi', ['peanut']], ['no peanuts', ['peanut']], ['bina doodh ke', ['dairy']], ['without dairy, soy or egg', ['dairy', 'egg', 'soy']],
    ["my friend can't have nuts of any kind", ['peanut', 'tree_nut']], ['I am allergic to soy', ['soy']], ['gluten free please', ['gluten']], ['anda mat dalna', ['egg']],
    ['no, I want egg biryani', []], ['nahi, anda biryani chahiye', []], ['egg fried rice please', []], ['paneer without onion', []],
  ] as const)('%s', (s, a) => expect(extractAllergens(s).sort()).toEqual([...a]));
});
