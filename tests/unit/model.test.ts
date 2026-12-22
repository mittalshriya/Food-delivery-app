import { describe, expect, it } from 'vitest';
import { withBackup } from '../../src/agent/model.js';

type Part = { type: string; error?: unknown };
const streamOf = (parts: Part[], hang = false) => new ReadableStream<Part>({ start(c) { parts.forEach((p) => c.enqueue(p)); if (!hang) c.close(); } });
const fake = (id: string, answer: () => unknown) => {
  const m = { specificationVersion: 'v4', provider: 'test', modelId: id, supportedUrls: {}, calls: 0, doGenerate: async () => { throw new Error('unused'); }, doStream: async () => { m.calls++; const r = answer(); if (r instanceof Error) throw r; return { stream: r }; } };
  return m;
};
const failing = (statusCode: number) => Object.assign(new Error('no'), { statusCode });
const says = (text: string) => () => streamOf([{ type: 'stream-start' }, { type: text }, { type: 'finish' }]);
async function ask(m: unknown): Promise<string[]> {
  const { stream } = await (m as { doStream(p: unknown): Promise<{ stream: ReadableStream<Part> }> }).doStream({ prompt: [] });
  const out: string[] = [];
  for await (const p of stream as unknown as AsyncIterable<Part>) out.push(p.type);
  return out;
}

describe('backup model', () => {
  it.each([429, 503])('takes over on %s, rests the primary, then goes back to it', async (code) => {
    let t = 0;
    const a = fake('a', () => failing(code)); const b = fake('b', says('b'));
    const m = withBackup(a as never, b as never, () => t);
    expect(await ask(m)).toEqual(['stream-start', 'b', 'finish']);
    await ask(m);
    expect([a.calls, b.calls]).toEqual([1, 2]);
    t = 21_000; await ask(m);
    expect([a.calls, b.calls]).toEqual([2, 3]);
  });
  it('takes over when the primary connects but says nothing', async () => {
    const a = fake('a', () => streamOf([{ type: 'stream-start' }], true)); const b = fake('b', says('b'));
    expect(await ask(withBackup(a as never, b as never, () => 0, 50))).toContain('b');
  });
  it('takes over when the primary never even connects', async () => {
    const a = fake('a', says('a')); a.doStream = () => new Promise(() => undefined);
    expect(await ask(withBackup(a as never, fake('b', says('b')) as never, () => 0, 50))).toContain('b');
  });
  it('takes over when the overload arrives inside the stream', async () => {
    const a = fake('a', () => streamOf([{ type: 'stream-start' }, { type: 'error', error: failing(503) }]));
    expect(await ask(withBackup(a as never, fake('b', says('b')) as never))).toContain('b');
  });
  it('gives up when both are silent, instead of hanging', async () => {
    const quiet = () => streamOf([], true);
    await expect(ask(withBackup(fake('a', quiet) as never, fake('b', quiet) as never, () => 0, 30, []))).rejects.toThrow('did not start');
  });
  it('waits for a free slot when both are over the limit', async () => {
    let n = 0;
    const b = fake('b', () => (n++ < 2 ? failing(429) : says('b')()));
    expect(await ask(withBackup(fake('a', () => failing(429)) as never, b as never, () => 0, 1000, [5, 5]))).toContain('b');
    expect(b.calls).toBe(3);
  });
  it('leaves a model alone for longer once its daily allowance is gone', async () => {
    let t = 0;
    const a = fake('a', () => Object.assign(new Error('requests per day limit exceeded'), { statusCode: 429 }));
    const m = withBackup(a as never, fake('b', says('b')) as never, () => t);
    await ask(m); t = 60_000; await ask(m);
    expect(a.calls).toBe(1);
    t = 16 * 60_000; await ask(m);
    expect(a.calls).toBe(2);
  });
  it('does not hide real errors, and is unused while the primary works', async () => {
    const b = fake('b', says('b'));
    await expect(ask(withBackup(fake('a', () => failing(400)) as never, b as never))).rejects.toThrow('no');
    expect(await ask(withBackup(fake('a', says('a')) as never, b as never))).toEqual(['stream-start', 'a', 'finish']);
    expect(b.calls).toBe(0);
  });
});
