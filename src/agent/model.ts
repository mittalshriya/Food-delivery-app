import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { wrapLanguageModel, type LanguageModel } from 'ai';
import type { Config } from '../config.js';

type Wrappable = Parameters<typeof wrapLanguageModel>[0]['model'];
const REST_MS = 20_000;
/** A used-up daily allowance will not come back in seconds, so stop asking that model for a while. */
const DAILY_REST_MS = 15 * 60_000;
/** How long a model may stay silent before the other one is tried. Normal answers start within a few seconds. */
const SILENCE_MS = 10_000;
/** Pauses before trying again when both models are busy. Free limits are counted per minute, so a slot soon opens. */
const WAITS_MS = [4_000, 8_000, 12_000];

class SilentModel extends Error {
  readonly statusCode = 503;
  constructor() { super('The model did not start answering in time.'); }
}

/** The provider refused for now: over the rate limit, overloaded, or silent. */
export const isBusy = (e: unknown): boolean => [429, 500, 503].includes((e as { statusCode?: number } | null)?.statusCode ?? 0);

/** The provider says today's allowance is gone. */
export const isDailyLimit = (e: unknown): boolean => /per ?day/i.test((e as { message?: string } | null)?.message ?? '');

/** Parts that arrive before the model has really said anything. */
const PREAMBLE = new Set(['stream-start', 'response-metadata']);

type Params = { abortSignal?: AbortSignal | undefined };
type Result = { stream: ReadableStream<{ type: string; error?: unknown }> };

/** Starts a model call and waits for its first real output, so a call that hangs or fails at once can still be replaced. */
async function start(call: (p: Params) => PromiseLike<Result>, params: Params, silenceMs: number): Promise<Result> {
  const cut = new AbortController();
  const signal = params.abortSignal ? AbortSignal.any([params.abortSignal, cut.signal]) : cut.signal;
  let timer: NodeJS.Timeout | undefined;
  const silence = new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new SilentModel()); cut.abort(); }, silenceMs); });
  const begin = async (): Promise<Result> => {
    const result = await call({ ...params, abortSignal: signal });
    const reader = result.stream.getReader();
    const held: { type: string; error?: unknown }[] = [];
    let ended = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) { ended = true; break; }
      if (value.type === 'error' && isBusy(value.error)) throw value.error;
      held.push(value);
      if (!PREAMBLE.has(value.type)) break;
    }
    const stream = new ReadableStream<{ type: string; error?: unknown }>({
      async pull(c) {
        const next = held.shift();
        if (next) { c.enqueue(next); return; }
        if (ended) { c.close(); return; }
        const { done, value } = await reader.read();
        if (done) c.close(); else c.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    });
    return { ...result, stream };
  };
  const work = begin();
  work.catch(() => undefined); // it may still fail after the silence limit has already answered
  try { return await Promise.race([work, silence]); } finally { clearTimeout(timer); }
}

/**
 * Uses `backup` when `primary` is busy or silent, then leaves the primary alone for a short while.
 * Gemini's free limits are counted per model, so a second model gives a busy app more room at no cost.
 */
export function withBackup(primary: Wrappable, backup: Wrappable, now: () => number = Date.now, silenceMs = SILENCE_MS, waits = WAITS_MS): LanguageModel {
  let restUntil = 0;
  const backupCall = (p: Params) => (backup as unknown as { doStream(p: Params): PromiseLike<Result> }).doStream(p);
  const primaryCall = (p: Params) => (primary as unknown as { doStream(p: Params): PromiseLike<Result> }).doStream(p);
  return wrapLanguageModel({
    model: primary,
    middleware: {
      wrapStream: async (options) => {
        type Out = Awaited<ReturnType<typeof options.doStream>>;
        const p = options.params as Params;
        for (let round = 0; ; round++) {
          if (now() >= restUntil) {
            try { return await start(primaryCall, p, silenceMs) as unknown as Out; } catch (e) {
              if (p.abortSignal?.aborted || !isBusy(e)) throw e;
              restUntil = now() + (isDailyLimit(e) ? DAILY_REST_MS : REST_MS);
            }
          }
          try { return await start(backupCall, p, silenceMs) as unknown as Out; } catch (e) {
            const wait = waits[round];
            if (wait === undefined || p.abortSignal?.aborted || !isBusy(e)) throw e;
            await new Promise((r) => setTimeout(r, wait));
          }
        }
      },
    },
  });
}

/** Genie's model from the settings, or undefined when there is no key. */
export function modelFromConfig(config: Config): LanguageModel | undefined {
  if (!config.geminiApiKey) return undefined;
  const google = createGoogleGenerativeAI({ apiKey: config.geminiApiKey });
  const primary = google(config.geminiModel);
  return withBackup(primary, google(config.geminiBackupModel ?? config.geminiModel));
}
