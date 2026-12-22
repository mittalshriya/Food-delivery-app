import type { Cart, Diet, OrderStatus, VegType, Warning } from './types';

export const money = (rupees: number) =>
  `₹${rupees.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export const duration = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const timeFormat = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
export const time = (iso: string) => timeFormat.format(new Date(iso));
export const day = (iso: string) => dayFormat.format(new Date(iso));

/** The server owns the arithmetic. This only words its numbers. */
export const cartSummary = (cart: Cart | null) =>
  cart && cart.item_count > 0
    ? { empty: false, count: plural(cart.item_count, 'item'), total: money(cart.total) }
    : { empty: true, count: 'No items', total: money(0) };

const ALLERGENS: Record<string, string> = { tree_nut: 'tree nuts', peanut: 'peanuts', egg: 'egg' };
export const allergen = (key: string) => ALLERGENS[key] ?? key.replaceAll('_', ' ');
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const fullAddress = (address: string, city: string) =>
  (address.toLowerCase().includes(city.toLowerCase()) ? address : [address, city].filter(Boolean).join(', '));

/** Some server warnings are worded for assistants ("ask the user"), so those are reworded here. */
export const warningText = (w: Warning, total: number, budget: number) =>
  (w.code === 'OVER_BUDGET' ? `${money(total)} is above your usual budget of ${money(budget)}.` : w.message);

export const list = (words: string[]) =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;

export const DIETS: Record<Diet, { label: string; hint: string; marks: VegType[] }> = {
  veg: { label: 'Veg', hint: 'No meat, fish or egg', marks: ['veg'] },
  jain: { label: 'Jain', hint: 'Veg dishes marked Jain-friendly', marks: ['veg'] },
  eggetarian: { label: 'Eggetarian', hint: 'Veg and egg', marks: ['veg', 'egg'] },
  nonveg: { label: 'Non-veg', hint: 'Everything', marks: ['veg', 'egg', 'nonveg'] },
};

export const STATUS_STEPS: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
export const STATUS_LABEL: Record<OrderStatus, string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};
export const isFinal = (status: OrderStatus) => status === 'DELIVERED' || status === 'CANCELLED';
