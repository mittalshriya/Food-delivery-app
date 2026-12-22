const STOP = new Set(['a', 'an', 'the', 'some', 'any', 'me', 'my', 'i', 'want', 'get', 'order', 'for', 'of', 'and', 'with', 'in', 'on', 'to', 'please', 'food', 'dish', 'dishes', 'something']);

export function stem(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (/(ches|shes|sses|xes|zes)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export function queryTokens(q: string): string[] {
  return words(q).filter((w) => !STOP.has(w)).map(stem);
}

/** True when the (stemmed) token starts a word of the text. */
export function matchesWord(token: string, text: string): boolean {
  return words(text).some((w) => stem(w).startsWith(token));
}
