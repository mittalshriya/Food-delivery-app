import { describe, expect, it } from 'vitest';
import { replyLanguage } from '../../src/agent/language.js';

describe('reply language', () => {
  it.each([
    [['chicken biryani for two'], 'english'], [['make it two'], 'english'], [['something nice'], 'english'], [['ok'], 'english'],
    [['300 ke andar kuch teekha'], 'hinglish'], [['ek jeera rice cart mein daal do', 'do kar do'], 'hinglish'], [['kuch teekha chahiye', 'ok'], 'hinglish'],
    [['kuch teekha chahiye', 'please show me the menu'], 'english'], [['get me dal makhani', 'haan ji'], 'hinglish'],
  ] as const)('%j -> %s', (m, l) => expect(replyLanguage([...m])).toBe(l));
});
