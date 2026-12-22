import { describe, expect, it } from 'vitest';
import { isBusy, paceModel } from '../../evals/pacing.js';

function fake(script: ((n: number) => unknown)) {
  let n = 0;
  const base = { specificationVersion: 'v4', provider: 'test', modelId: 'm', supportedUrls: {}, doGenerate: async () => { throw new Error('unused'); }, doStream: async () => { const r = script(n++); if (r instanceof Error) throw r; return r; } };
  let t = 0;
  const clock = { now: () => t, sleep: async (ms: number) => { t += ms; } };
  return { base: base as never, clock, calls: () => n, time: () => t };
}
const busy = (statusCode: number, message = 'busy') => Object.assign(new Error(message), { statusCode });

describe('eval pacing', () => {
  it('waits for a free slot and counts the wait', async () => {
    const f = fake(() => ({ stream: null }));
    const p = paceModel(f.base, 2, f.clock);
    for (let i = 0; i < 3; i++) await (p.model as any).doStream({ prompt: [] });
    expect(f.calls()).toBe(3);
    expect(f.time()).toBeGreaterThanOrEqual(60_000);
    expect(p.pausedMs()).toBe(f.time());
  });
  it('retries a busy provider, but not other errors or a daily quota', async () => {
    const f = fake((n) => (n === 0 ? busy(503) : { stream: null }));
    await (paceModel(f.base, 10, f.clock).model as any).doStream({ prompt: [] });
    expect(f.calls()).toBe(2);
    const bad = fake(() => busy(400));
    await expect((paceModel(bad.base, 10, bad.clock).model as any).doStream({ prompt: [] })).rejects.toThrow('busy');
    expect(bad.calls()).toBe(1);
    expect(isBusy(busy(429, 'Quota exceeded: requests per day'))).toBe(false);
    const spent = fake(() => busy(429, 'Generate content requests per day limit exceeded'));
    const p = paceModel(spent.base, 10, spent.clock);
    await expect((p.model as any).doStream({ prompt: [] })).rejects.toThrow('per day');
    expect([spent.calls(), p.dailyLimitHit()]).toEqual([1, true]);
  });
});
