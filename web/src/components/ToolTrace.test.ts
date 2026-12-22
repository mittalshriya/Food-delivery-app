import { describe, expect, it } from 'vitest';
import { stepText } from './ToolTrace';

describe('stepText', () => {
  it('hides the error code and the advice meant for the assistant', () => {
    expect(stepText({ ok: false, summary: 'OVER_LIMIT: The cart total ₹343 is above the stated limit of ₹300. Remove or swap items, or ask the user to raise the limit.' }))
      .toBe('The cart total ₹343 is above the stated limit of ₹300.');
  });
  it('leaves successful steps and plain messages alone', () => {
    expect(stepText({ ok: true, summary: 'Cart is empty. Done.' })).toBe('Cart is empty. Done.');
    expect(stepText({ ok: false, summary: 'That action is not available right now.' })).toBe('That action is not available right now.');
  });
});
