import { describe, expect, it, vi, afterEach } from 'vitest';
import { ApiError, setSignedOutHandler, streamChat } from './api';
import { createSseParser } from './sse';
import type { ChatEvent } from './types';

const parse = (chunks: string[]) => {
  const seen: string[] = [];
  const parser = createSseParser((d) => seen.push(d));
  chunks.forEach((c) => parser.push(c));
  parser.end();
  return seen;
};

describe('createSseParser', () => {
  const stream = 'data: {"a":1}\r\n\r\n: ping\r\n\r\nevent: order\r\ndata: one\r\ndata: two\r\n\r\ndata:last';
  const expected = ['{"a":1}', 'one\ntwo', 'last'];

  it('reads data lines, joins multi-line data and skips comments', () => {
    expect(parse([stream])).toEqual(expected);
  });
  it('gives the same result wherever the chunks are split', () => {
    for (let i = 1; i < stream.length; i += 1) expect(parse([stream.slice(0, i), stream.slice(i)])).toEqual(expected);
    expect(parse([...stream])).toEqual(expected);
  });
});

describe('streamChat', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const respond = (events: ChatEvent[], size = 3) => {
    const bytes = new TextEncoder().encode(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''));
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size));
        c.close();
      },
    });
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(body))));
  };
  const usage = { input_tokens: 1, output_tokens: 1, cost_usd: 0, tool_calls: 0, latency_ms: 1 };
  const run = (seen: ChatEvent[] = []) =>
    streamChat({ message: 'hi' }, (e) => seen.push(e), new AbortController().signal).then(() => seen);

  it('keeps characters that are split across chunks', async () => {
    respond([{ type: 'text', delta: 'पनीर ₹300' }, { type: 'done', usage }], 1);
    expect((await run())[0]).toEqual({ type: 'text', delta: 'पनीर ₹300' });
  });
  it('fails when the stream ends without a done event', async () => {
    respond([{ type: 'text', delta: 'half' }]);
    await expect(run()).rejects.toMatchObject({ code: 'STREAM_CUT' });
  });
  it('fails with the message from an error event', async () => {
    respond([{ type: 'error', code: 'LLM', message: 'No reply.' }]);
    await expect(run()).rejects.toMatchObject({ code: 'LLM', message: 'No reply.' });
  });
  it('reports an expired session', async () => {
    const signedOut = vi.fn();
    setSignedOutHandler(signedOut);
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(
      new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Sign in.' } }), { status: 401 }),
    )));
    await expect(run()).rejects.toBeInstanceOf(ApiError);
    expect(signedOut).toHaveBeenCalledOnce();
  });
});
