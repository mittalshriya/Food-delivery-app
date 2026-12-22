import { describe, expect, it } from 'vitest';
import { cartSummary } from '../lib/format';
import type { Cart, ChatEvent, Preview } from '../lib/types';
import { chatReducer, initialChat, isCurrent, sameCart, type ChatState } from './chatReducer';

const cart = (quantity: number, price = 1150): Cart => ({
  restaurant: { id: 'R001', name: 'Chaat Hub 1', cuisine: 'South Indian', is_open: true },
  items: quantity ? [{
    dish_id: 'D0001', name: 'Mysore Masala Dosa', veg_type: 'veg', spice_level: 4, allergens: [],
    unit_price: price, quantity, line_total: price * quantity,
  }] : [],
  total: price * quantity, item_count: quantity, eta_minutes: 20, avoid_allergens: [], warnings: [],
});
const preview: Preview = {
  step: 1, expires_at: '2026-12-21T10:00:00Z', restaurant: { id: 'R001', name: 'Chaat Hub 1' },
  items: cart(1).items, total: 1150, address: 'MG Road', eta_minutes: 20, warnings: [],
};
const event = (state: ChatState, e: ChatEvent, cartChanged = false) =>
  chatReducer(state, { type: 'event', event: e, cartChanged });

describe('cart total', () => {
  it('shows the server count and total with Indian grouping', () => {
    expect(cartSummary(cart(1))).toEqual({ empty: false, count: '1 item', total: '₹1,150' });
    expect(cartSummary(cart(100)).total).toBe('₹1,15,000');
    expect(cartSummary(cart(0)).empty).toBe(true);
    expect(cartSummary(null).empty).toBe(true);
  });
  it('knows when the contents changed', () => {
    expect(sameCart(cart(1), cart(1))).toBe(true);
    expect(sameCart(cart(1), cart(2))).toBe(false);
  });
});

describe('chat state', () => {
  const sent = chatReducer(initialChat, { type: 'send', id: 'm1', text: 'dosa', retry: false });
  const waiting = event(sent, { type: 'preview', preview });

  it('drops the pending preview when the cart changes, and only then', () => {
    expect(waiting.pending).toBe(preview);
    expect(event(waiting, { type: 'cart', cart: cart(1) }, false).pending).not.toBeNull();
    expect(event(waiting, { type: 'cart', cart: cart(2) }, true).pending).toBeNull();
    expect(chatReducer(waiting, { type: 'cart_changed' }).pending).toBeNull();
  });
  it('only the newest unanswered preview can be confirmed', () => {
    const second: Preview = { ...preview, step: 2 };
    const answered = chatReducer(waiting, { type: 'send', id: 'm2', text: 'yes', retry: false });
    expect(isCurrent(waiting, preview)).toBe(true);
    expect(isCurrent(answered, preview)).toBe(false);
    const asked = event(answered, { type: 'preview', preview: second });
    expect(isCurrent(asked, second)).toBe(true);
    expect(isCurrent(asked, preview)).toBe(false);
  });
  it('replaces the failed reply on retry without repeating the message', () => {
    const failed = chatReducer(sent, { type: 'failed', error: { code: 'X', message: 'No.' } });
    const again = chatReducer(failed, { type: 'send', id: 'm2', text: 'dosa', retry: true });
    expect(again.turns.map((t) => t.role)).toEqual(['user', 'assistant']);
    expect(again.turns[1]).toMatchObject({ status: 'streaming', blocks: [] });
  });
  it('restores a pending preview with the history', () => {
    const state = chatReducer(initialChat, {
      type: 'history',
      conversation: { conversation_id: 'k', messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], preview },
    });
    expect(state.pending).toEqual(preview);
    expect(state.turns[1]).toMatchObject({ blocks: [{ kind: 'text' }, { kind: 'preview' }] });
  });
});
