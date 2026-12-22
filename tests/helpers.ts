import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createApp, type BuiltApp } from '../src/app.js';
import type { LanguageModel } from 'ai';
import type { Config } from '../src/config.js';
import type { Db } from '../src/db/index.js';

export interface TestApp extends BuiltApp {
  base: string;
  clock: { t: number };
  stop(): Promise<void>;
}

/** Boots the whole service on an ephemeral port with a controllable clock. */
export async function boot(config: Partial<Config> = {}, db?: Db, model?: LanguageModel): Promise<TestApp> {
  const clock = { t: Date.now() };
  const built = await createApp({ ...(db ? { db } : {}), ...(model ? { model } : {}), config: { webDist: 'no-web-build', now: () => clock.t, rateLimit: { enabled: false, windowMs: 60_000, authMax: 1000, evalMax: 1000 }, ...config } });
  const server: Server = await new Promise((resolve) => { const s = built.app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    ...built, base, clock,
    async stop() {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await built.close();
    },
  };
}

export async function api(base: string, method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...opts.headers },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, json, text, headers: res.headers };
}

export async function newUser(base: string, profile: Record<string, unknown>) {
  const r = await api(base, 'POST', '/api/eval/token', { body: { allergens: [], budget: 500, ...profile } });
  if (r.status !== 200) throw new Error(`eval token failed ${r.status} ${r.text}`);
  return r.json.token as string;
}

export async function mcpClient(base: string, token: string) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { authProvider: { token: async () => token } }));
  return {
    client,
    async call(name: string, args: Record<string, unknown> = {}) {
      const r: any = await client.callTool({ name, arguments: args });
      const raw = (r.content ?? []).map((c: any) => c.text ?? '').join('\n');
      const data = r.structuredContent ?? (() => { try { return JSON.parse(raw); } catch { return undefined; } })();
      return { ok: !r.isError, data, code: data?.error?.code as string | undefined, raw };
    },
  };
}
