/**
 * Decides whether a chat message is a clear, unconditional "yes, place it".
 * Fails closed: the whole message must be built from affirmative or filler words
 * and contain at least one affirmative word. Anything else (a question, a
 * condition, a change, a negation, an unknown word) is NOT a yes.
 */
const CORE = new Set([
  'yes', 'yeah', 'yep', 'yup', 'y', 'ok', 'okay', 'sure', 'confirm', 'confirmed', 'proceed', 'absolutely', 'definitely', 'correct',
  'ahead', 'haan', 'han', 'haa', 'ha', 'bilkul', 'theek', 'thik', '👍', '✅',
]);
const FILLER = new Set([
  'the', 'it', 'my', 'this', 'that', 'order', 'please', 'pls', 'plz', 'now', 'ji', 'hai', 'ho', 'to', 'go', 'do', "let's", 'lets',
  'then', 'perfect', 'great', 'good', 'fine', 'looks', 'sounds', 'all', 'right', 'dijiye', 'de', 'kar', 'karo', 'kardo', 'isko', 'yahi', 'wahi', 'sir', 'bhai',
  'i', 'amount', 'total',
]);
const BLOCK = new Set([
  'no', 'not', 'nope', 'nah', "don't", 'dont', 'never', 'nahi', 'nahin', 'nhi', 'mat', 'ruko', 'ruk', 'wait', 'stop', 'cancel', 'hold', 'later', 'but', 'par', 'lekin',
  'magar', 'however', 'except', 'unless', 'if', 'change', 'add', 'make', 'instead', 'also', 'more', 'remove', 'swap', 'replace', 'without', 'abhi', 'pehle', 'first',
  'before', 'after', 'actually', 'hmm', 'maybe',
]);

/** Words that make the following "do" a verb, and words that can be the object of "do" or "place". */
const DO_BEFORE = new Set(['kar', 'de']);
const OBJECT = new Set(['it', 'this', 'that', 'the', 'my', 'order']);

export function isClearYes(text: string): boolean {
  if (typeof text !== 'string') return false;
  const raw = text.trim().toLowerCase();
  if (!raw || raw.length > 60 || raw.includes('?') || raw.includes('\n')) return false;
  const tokens = raw.split(/[\s,.!;:()"`~*_\-–—]+/).map((t) => t.replace(/^'+|'+$/g, '')).filter(Boolean);
  if (!tokens.length || tokens.length > 8) return false;
  let core = false;
  for (const [i, t] of tokens.entries()) {
    if (BLOCK.has(t)) return false;
    // "do" is also Hindi for "two": "haan do kar do" means "yes, make it two". Accept only the "please do it" uses.
    if (t === 'do' && !DO_BEFORE.has(tokens[i - 1] ?? '') && !OBJECT.has(tokens[i + 1] ?? '')) return false;
    if (t === 'place' && OBJECT.has(tokens[i + 1] ?? '')) { core = true; continue; }
    if (CORE.has(t)) { core = true; continue; }
    if (FILLER.has(t)) continue;
    return false;
  }
  return core;
}
