import { allergenWords } from '../domain/vocab.js';

/** A price limit stated in chat ("under 300", "300 ke andar"), in whole rupees, or null. */
export function extractLimit(text: string): number | null {
  const t = text.toLowerCase().replace(/(\d),(\d{3})/g, '$1$2');
  const noUnit = String.raw`(?!\d)(?!\s*(?:min|mins|minute|minutes|hour|hours|hr|hrs|km|kms|people|persons|pax|items?|plates?|portions?|pieces?|pcs|%))`;
  const num = String.raw`(?:rs\.?|₹|inr|rupees?)?\s*(\d{2,6})${noUnit}`;
  const patterns = [
    new RegExp(String.raw`\b(?:under|below|less than|lesser than|within|upto|up to|max(?:imum)?|not more than|no more than|at most|cheaper than|(?:budget|limit)(?:\s+(?:of|is|to|at))?)\s*${num}`),
    new RegExp(String.raw`${num}\s*(?:rupees?|rs|₹)?\s*(?:ke|ki|ka)?\s*(?:andar|ander|neeche|tak|bhitar|se kam|se neeche)\b`),
    new RegExp(String.raw`\b(\d{2,6})\s*(?:max|maximum|or less|or below)\b`),
    /\b(?:have|only|exactly|just|sirf|bas)\s+(?:only\s+|exactly\s+|just\s+)?(?:rs\.?|₹|inr)?\s*(\d{2,6})(?!\d)\s*(?:rupees?|rupaye|rupaiye|rupay|rs|bucks)\b/,
  ];
  for (const p of patterns) {
    const m = p.exec(t);
    if (m?.[1]) { const n = Number(m[1]); if (n >= 1 && n <= 1_000_000) return n; }
  }
  return null;
}

/** True when the user lifts an earlier price limit. */
export function liftsLimit(text: string): boolean {
  return /\b(?:no (?:price )?(?:limit|budget)|(?:ignore|forget|remove|drop) (?:the |my )?(?:price )?(?:limit|budget)|(?:price|budget) (?:doesn['’]?t|does not) matter|koi limit nahi|(?:limit|budget) (?:hata|chhodo|chodo))\b/i.test(text);
}

const TRIGGER = /^(?:no|without|avoid|avoiding|except|bina|exclude|excluding|minus|cant|cannot)$/;
const AFTER = /^(?:allergy|allergic|free|intolerant|intolerance|allergies|nahi|nahin|nhi|mat)$/;
/** Words that may sit between an allergen and a following cue: "moongfali bilkul nahi". */
const BETWEEN = /^(?:bilkul|se|ka|ke|ki|ko|to|hai|wala|wali|zara|bhi)$/;

/** Extra allergens stated in chat. Only ever adds restrictions: an allergen word next to a restriction cue counts. */
export function extractAllergens(text: string): string[] {
  const found = new Set<string>();
  // Work clause by clause, so "no, I want egg biryani" does not ban egg. A clause that is only allergen
  // words continues the list before it: "without dairy, soy or egg".
  const clauses: string[][] = [];
  for (const c of text.toLowerCase().replace(/['’]/g, '').split(/[,.;:!?\n]+/)) {
    const w = c.replace(/[^a-z0-9_\s-]+/g, ' ').replace(/-/g, ' ').split(/\s+/).filter(Boolean);
    if (!w.length) continue;
    const listOnly = w.every((x, i) => /^(?:or|and|aur|ya|nor|tree)$/.test(x) || allergenWords(x).length > 0 || (i > 0 && allergenWords(`${w[i - 1]}${x}`).length > 0));
    const last = clauses.at(-1);
    if (listOnly && last && last.length > 1) last.push(...w); else clauses.push(w);
  }
  for (const words of clauses) scanClause(words, found);
  return [...found];
}

function scanClause(words: string[], found: Set<string>): void {
  /** Reads an allergen term at index i (one or two words). Returns how many words it used. */
  const read = (i: number): number => {
    const two = words[i] && words[i + 1] ? allergenWords(`${words[i]}${words[i + 1]}`) : [];
    if (two.length) { two.forEach((a) => found.add(a)); return 2; }
    const one = words[i] ? allergenWords(words[i]!) : [];
    one.forEach((a) => found.add(a));
    return 1;
  };
  const scan = (from: number, count: number) => { for (let j = from; j < Math.min(words.length, from + count);) j += read(j); };
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (TRIGGER.test(w) || w === 'allergic' || w === 'allergy') scan(i + 1, 6);
    if (AFTER.test(w) && i > 0) {
      let k = i - 1;
      while (k > 0 && BETWEEN.test(words[k]!)) k -= 1;
      if (k >= 0) read(k > 0 && allergenWords(`${words[k - 1]}${words[k]}`).length ? k - 1 : k);
    }
  }
}
