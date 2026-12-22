import { wrapLanguageModel, type LanguageModel } from 'ai';
import { isDailyLimit } from '../src/agent/model.js';

type Wrappable = Parameters<typeof wrapLanguageModel>[0]['model'];
const RETRY_WAITS = [5_000, 15_000, 30_000, 60_000];

/** Total time spent waiting for the provider's rate limit or an overloaded model, so it can be left out of latency. */
export interface Pace { model: LanguageModel; pausedMs(): number; dailyLimitHit(): boolean }

export const isBusy = (e: unknown): boolean => {
  const err = e as { statusCode?: number; message?: string };
  if (isDailyLimit(e)) return false; // waiting a minute does not bring back a daily quota
  return err?.statusCode === 429 || err?.statusCode === 503;
};

/** Keeps model calls under `rpm` in any 60 seconds and waits out 429 and 503 answers. Used by the evals only. */
export function paceModel(base: Wrappable, rpm: number, clock = { now: () => Date.now(), sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) }): Pace {
  const starts: number[] = [];
  let paused = 0;
  let daily = false;
  const pause = async (ms: number) => { paused += ms; await clock.sleep(ms); };
  const slot = async () => {
    for (;;) {
      const now = clock.now();
      while (starts.length && now - starts[0]! >= 60_000) starts.shift();
      if (starts.length < rpm) { starts.push(now); return; }
      await pause(60_000 - (now - starts[0]!) + 50);
    }
  };
  const model = wrapLanguageModel({
    model: base,
    middleware: {
      wrapStream: async ({ doStream }) => {
        for (let attempt = 0; ; attempt++) {
          await slot();
          const began = clock.now();
          try { return await doStream(); } catch (e) {
            if (isDailyLimit(e)) daily = true;
            const wait = RETRY_WAITS[attempt];
            if (wait === undefined || !isBusy(e)) throw e;
            paused += clock.now() - began; // the refused attempt is provider trouble too, not agent latency
            await pause(wait);
          }
        }
      },
    },
  });
  return { model, pausedMs: () => paused, dailyLimitHit: () => daily };
}
