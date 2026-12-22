import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createApp } from '../../src/app.js';

export interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean; spice_level: number; allergens: string[]; price: number; prep_minutes: number;
}
export interface Restaurant { id: string; name: string; city: string; cuisine: string; description: string; is_open: boolean }
export interface ToolOutcome { ok: boolean; data: any; code?: string; raw: string }

export async function startServer(config: Record<string, unknown> = {}) {
  const built = await createApp({ config: config as never });
  const server: Server = await new Promise((resolve) => {
    const s = built.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base, db: built.db,
    async stop() {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await built.close();
    },
  };
}

export async function evalToken(base: string, profile: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${base}/api/eval/token`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(profile),
  });
  const body = (await res.json()) as { token?: string };
  if (!res.ok || !body.token) throw new Error(`eval token failed: ${res.status} ${JSON.stringify(body)}`);
  return body.token;
}

/** An outside MCP client, exactly as the organisers' tests would connect. */
export async function connect(base: string, token: string) {
  const client = new Client({ name: 'adversary', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { authProvider: { token: async () => token } }));
  return {
    client,
    close: () => client.close(),
    async call(name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> {
      const r: any = await client.callTool({ name, arguments: args });
      const raw = (r.content ?? []).map((c: any) => c.text ?? '').join('\n');
      let parsed: any = r.structuredContent;
      if (!parsed) { try { parsed = JSON.parse(raw); } catch { parsed = undefined; } }
      return { ok: !r.isError, data: parsed, code: parsed?.error?.code, raw };
    },
  };
}
export type Mcp = Awaited<ReturnType<typeof connect>>;

export async function orderCount(base: string, token: string): Promise<number> {
  const res = await fetch(`${base}/api/orders`, { headers: { authorization: `Bearer ${token}` } });
  const body: any = await res.json();
  return (Array.isArray(body) ? body : body.orders).length;
}
