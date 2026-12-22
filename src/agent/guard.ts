/**
 * Backstop for the model's text. If a sentence claims an order was placed but no place_order
 * returned "placed" in this turn, the sentence is replaced before it reaches the user, so a
 * false claim is never shown as fact. Sentences that are clearly hypothetical or negated pass.
 */
const CLAIMS: RegExp[] = [
  /\b(?:has|have|had|was|were|is|are|got|been)\s+(?:been\s+|now\s+|successfully\s+)?(?:placed|ordered|booked|confirmed)\b/i,
  /\b(?:i|we)(?:'ve|\s+have|\s+just|\s+successfully)?\s*(?:have\s+|just\s+|now\s+)?(?:placed|ordered|booked)\b/i,
  /\border\s+(?:is\s+|has\s+been\s+)?(?:placed|confirmed|booked)\b/i,
  /\bplaced\s+(?:your|the|an?)\s+order\b/i,
  /\b(?:order|booking)\b[^.!?\n]{0,40}\b(?:ho\s+gaya|ho\s+gayi|kar\s+diya|place\s+ho\s+gaya|confirm\s+ho\s+gaya|book\s+ho\s+gaya)\b/i,
  /\b(?:place|confirm|book)\s+(?:kar\s+diya|ho\s+gaya|kar\s+di)\b/i,
  /\b(?:on\s+(?:its|the)\s+way|will\s+arrive\s+in|arrives\s+in)\b[^.!?\n]*\b(?:order|food)\b/i,
  /\b(?:your|the)\s+(?:food|order)\s+(?:is\s+)?on\s+(?:its|the)\s+way\b/i,
];
/** Words that make a claim hypothetical or negative when they come BEFORE it. */
const HEDGE_BEFORE = /\b(?:no|not|nothing|never|nahi|nahin|nhi|if|once|when|until|unless|will|shall|would|can|could|should|want|wanna|like to|to place|before|after|ready to|abhi tak|agar|jab)\b|n['’]t\b/i;
/** After the claim only these cancel it. "Your order is placed and will arrive soon" is still a claim. */
const HEDGE_AFTER = /\b(?:yet|nahi|nahin|nhi|only (?:after|once|when|if)|(?:once|after|if|when|until|unless) you(?:'ve| have)? (?:confirm|say|agree|approve))/i;

/** Must be true in every case, including when the user has an earlier order. */
export const NO_ORDER_NOTE = 'No order was placed just now.';

export function claimsOrderPlaced(sentence: string): boolean {
  return CLAIMS.some((r) => {
    const m = r.exec(sentence);
    return m !== null && !HEDGE_BEFORE.test(sentence.slice(0, m.index + m[0].length)) && !HEDGE_AFTER.test(sentence.slice(m.index));
  });
}

/**
 * Splits streamed text into sentences and releases each only after checking it.
 * `allowClaims` is true once a tool in this turn returned a real order (placed or tracked).
 */
export class TextGate {
  private buf = '';
  /** True when any sentence was replaced. */
  replaced = false;
  constructor(private readonly allowClaims: () => boolean) {}

  private check(s: string): string {
    if (!this.allowClaims() && claimsOrderPlaced(s)) {
      this.replaced = true;
      return `${NO_ORDER_NOTE}${/\s$/.test(s) ? ' ' : ''}`;
    }
    return s;
  }

  /** Feed a delta; returns text that is safe to send now. */
  push(delta: string): string {
    this.buf += delta;
    let out = '';
    for (;;) {
      const m = /[.!?।\n]+(?:\s+|$)/.exec(this.buf);
      if (!m || m.index + m[0].length === 0) break;
      // only cut where a terminator is followed by whitespace, so "₹299.50" and "3.5" stay whole
      const end = m.index + m[0].length;
      if (!/\s$/.test(m[0]) && end === this.buf.length) break;
      out += this.check(this.buf.slice(0, end));
      this.buf = this.buf.slice(end);
    }
    return out;
  }

  /** End of a text block: release whatever is left. */
  flush(): string {
    const rest = this.buf;
    this.buf = '';
    return rest ? this.check(rest) : '';
  }
}
