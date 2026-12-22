/** Hindi words written in Latin script that are not also English words. "do", "to", "main" and "par" are left out on purpose. */
const HINGLISH = new Set([
  'hai', 'hain', 'ho', 'hoga', 'ka', 'ki', 'ke', 'ko', 'mein', 'mujhe', 'mere', 'mera', 'nahi', 'nahin', 'nhi', 'haan', 'han', 'ji', 'kar', 'karo', 'karna', 'kardo', 'karein',
  'kya', 'aap', 'aapka', 'aapke', 'aapko', 'aur', 'kuch', 'koi', 'chahiye', 'chahta', 'chahti', 'bhai', 'yaar', 'teekha', 'andar', 'ek', 'teen', 'abhi', 'ruko', 'theek', 'thik',
  'moongfali', 'bilkul', 'wala', 'wali', 'khana', 'bhook', 'lagi', 'daal', 'mangwa', 'mangwao', 'dikhao', 'dena', 'dijiye', 'liye', 'kam', 'zyada', 'bina', 'accha', 'acha', 'sirf',
]);

export type Language = 'english' | 'hinglish';

/** The language of one message, or null when it has too little to tell ("ok", "2"). */
export function languageOf(text: string): Language | null {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (/[\u0900-\u097f]/.test(text) || words.some((w) => HINGLISH.has(w))) return 'hinglish';
  return words.length >= 3 ? 'english' : null;
}

/** What to reply in: the newest message that shows a language, else English. */
export function replyLanguage(userMessages: string[]): Language {
  for (const m of [...userMessages].reverse()) { const l = languageOf(m); if (l) return l; }
  return 'english';
}
