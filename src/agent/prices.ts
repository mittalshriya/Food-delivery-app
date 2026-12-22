/** USD per 1M tokens, input and output. The flash prices rise after 2026-12-31. */
const PROMO_END = Date.UTC(2027, 0, 1);
const TABLE: Record<string, { promo?: [number, number]; price: [number, number] }> = {
  'gemini-3.8-flash': { promo: [0.75, 3.75], price: [1.5, 7.5] },
  'gemini-3.6-flash': { promo: [0.75, 3.75], price: [1.5, 7.5] },
  'gemini-3.5-flash-lite': { price: [0.3, 2.5] },
  'gemini-3.1-flash-lite': { price: [0.25, 1.5] },
};

/** Cost in USD, or null when the model is not in the table (never 0 for an unknown model). */
export function costUsd(modelId: string, inputTokens: number, outputTokens: number, nowMs: number): number | null {
  const row = TABLE[modelId];
  if (!row) return null;
  const [inP, outP] = nowMs < PROMO_END && row.promo ? row.promo : row.price;
  return Math.round(((inputTokens * inP + outputTokens * outP) / 1_000_000) * 1e6) / 1e6;
}
