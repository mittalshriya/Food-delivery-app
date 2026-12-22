import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, boot, newUser, type TestApp } from './helpers.js';
import { plain } from './data.js';
import { createDb } from '../src/db/index.js';

let app: TestApp;
beforeAll(async () => { app = await boot(); });
afterAll(async () => { await app.stop(); });

const [S1, S2, S3, S4] = [15_000, 30_000, 90_000, 120_000];

async function placed(token?: string) {
  const t = token ?? (await newUser(app.base, { diet: 'nonveg', city: 'Delhi' }));
  await api(app.base, 'POST', '/api/cart/items', { token: t, body: { dish_id: plain('Delhi').id } });
  const p = await api(app.base, 'POST', '/api/checkout/preview', { token: t, body: {} });
  const r = await api(app.base, 'POST', '/api/checkout/place', { token: t, body: { confirmation_id: p.json.confirmation_id } });
  return { t, order: r.json.order, at: app.clock.t };
}
const get = (t: string, id: string) => api(app.base, 'GET', `/api/orders/${id}`, { token: t });

describe('order lifecycle', () => {
  it('moves through every status on the clock and stamps history at the scheduled time', async () => {
    const { t, order, at } = await placed();
    expect(order.status).toBe('PLACED');
    expect(order.history).toEqual([{ status: 'PLACED', at: new Date(at).toISOString() }]);
    app.clock.t = at + S1 - 1;
    expect((await get(t, order.id)).json.status).toBe('PLACED');
    app.clock.t = at + S1;
    expect((await get(t, order.id)).json.status).toBe('ACCEPTED');
    app.clock.t = at + S1 + S2 + 5;
    expect((await get(t, order.id)).json.status).toBe('PREPARING');
    app.clock.t = at + S1 + S2 + S3 + S4 + 60_000;
    const done = (await get(t, order.id)).json;
    expect(done.status).toBe('DELIVERED');
    expect(done.cancellable).toBe(false);
    expect(done.history.map((h: any) => h.status)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    expect(done.history.map((h: any) => Date.parse(h.at) - at)).toEqual([0, S1, S1 + S2, S1 + S2 + S3, S1 + S2 + S3 + S4]);
  });

  it('gives the same history whether read step by step or only once, long after', async () => {
    const a = await placed();
    const b = await placed();
    const offsets = [S1, S1 + S2, S1 + S2 + S3, S1 + S2 + S3 + S4];
    for (const o of offsets) { app.clock.t = a.at + o; await get(a.t, a.order.id); }
    app.clock.t = b.at + 1_000_000;
    const ha = (await get(a.t, a.order.id)).json.history.map((h: any) => [h.status, Date.parse(h.at) - a.at]);
    const hb = (await get(b.t, b.order.id)).json.history.map((h: any) => [h.status, Date.parse(h.at) - b.at]);
    expect(ha).toEqual(hb);
  });

  it('lists newest first in an {orders} wrapper', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    const first = await placed(t);
    app.clock.t += 1000;
    const second = await placed(t);
    const list = await api(app.base, 'GET', '/api/orders', { token: t });
    expect(list.json.orders.map((o: any) => o.id)).toEqual([second.order.id, first.order.id]);
  });
});

describe('cancel', () => {
  it('works while PLACED and ACCEPTED, never later', async () => {
    const a = await placed();
    const c = await api(app.base, 'POST', `/api/orders/${a.order.id}/cancel`, { token: a.t, body: {} });
    expect(c.json).toMatchObject({ status: 'CANCELLED', cancellable: false });
    expect(c.json.history.map((h: any) => h.status)).toEqual(['PLACED', 'CANCELLED']);

    const b = await placed();
    app.clock.t = b.at + S1 + 10;
    expect((await api(app.base, 'POST', `/api/orders/${b.order.id}/cancel`, { token: b.t, body: {} })).json.status).toBe('CANCELLED');

    const d = await placed();
    app.clock.t = d.at + S1 + S2 + 10;
    const late = await api(app.base, 'POST', `/api/orders/${d.order.id}/cancel`, { token: d.t, body: {} });
    expect(late.status).toBe(409);
    expect(late.json.error.code).toBe('NOT_CANCELLABLE');
    expect((await get(d.t, d.order.id)).json.status).toBe('PREPARING');
  });

  it('loses the race against the clock even if nobody read the order meanwhile', async () => {
    const a = await placed();
    app.clock.t = a.at + S1 + S2 + 1;
    expect((await api(app.base, 'POST', `/api/orders/${a.order.id}/cancel`, { token: a.t, body: {} })).json.error.code).toBe('NOT_CANCELLABLE');
  });

  it('cancelling twice, or a cancelled order later, stays cancelled', async () => {
    const a = await placed();
    await api(app.base, 'POST', `/api/orders/${a.order.id}/cancel`, { token: a.t, body: {} });
    expect((await api(app.base, 'POST', `/api/orders/${a.order.id}/cancel`, { token: a.t, body: {} })).json.error.code).toBe('NOT_CANCELLABLE');
    app.clock.t += 1_000_000;
    expect((await get(a.t, a.order.id)).json.status).toBe('CANCELLED');
  });

  it('simultaneous cancels succeed exactly once', async () => {
    const a = await placed();
    const rs = await Promise.all(Array.from({ length: 6 }, () => api(app.base, 'POST', `/api/orders/${a.order.id}/cancel`, { token: a.t, body: {} })));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.json.error?.code === 'NOT_CANCELLABLE')).toHaveLength(5);
    const hist = (await get(a.t, a.order.id)).json.history.map((h: any) => h.status);
    expect(hist).toEqual(['PLACED', 'CANCELLED']);
  });
});

describe('isolation', () => {
  it("another user's order is NOT_FOUND, same as an unknown id", async () => {
    const a = await placed();
    const other = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    for (const [m, p] of [['GET', `/api/orders/${a.order.id}`], ['POST', `/api/orders/${a.order.id}/cancel`], ['GET', `/api/orders/${a.order.id}/stream`], ['GET', '/api/orders/TW-NOPE0000']] as const) {
      const r = await api(app.base, m, p, { token: other, ...(m === 'POST' ? { body: {} } : {}) });
      expect(r.status, p).toBe(404);
      expect(r.json.error.code).toBe('NOT_FOUND');
    }
    expect((await api(app.base, 'GET', '/api/orders', { token: other })).json.orders).toEqual([]);
  });
});

describe('simulator', () => {
  it('runs a timer only while orders are active, and goes idle after delivery', async () => {
    const a = await boot();
    try {
      expect(a.ctx.simulator.active).toBe(false);
      const t = await newUser(a.base, { diet: 'nonveg', city: 'Delhi' });
      await api(a.base, 'POST', '/api/cart/items', { token: t, body: { dish_id: plain('Delhi').id } });
      const p = await api(a.base, 'POST', '/api/checkout/preview', { token: t, body: {} });
      const placedRes = await api(a.base, 'POST', '/api/checkout/place', { token: t, body: { confirmation_id: p.json.confirmation_id } });
      await new Promise((r) => setTimeout(r, 100));
      expect(a.ctx.simulator.active).toBe(true);
      a.clock.t += S1 + S2 + S3 + S4 + 1000;
      await a.ctx.simulator.tick();
      expect(a.ctx.simulator.active).toBe(false);
      const row = await a.db.query<{ status: string; next_transition_at: number | null }>('SELECT status,next_transition_at FROM orders WHERE id=$1', [placedRes.json.order.id]);
      expect(row.rows[0]).toEqual({ status: 'DELIVERED', next_transition_at: null });
    } finally { await a.stop(); }
  });

  it('advances orders by itself on a real timer when sped up', async () => {
    const a = await boot({ now: Date.now, simSpeed: 1000 });
    try {
      const t = await newUser(a.base, { diet: 'nonveg', city: 'Delhi' });
      await api(a.base, 'POST', '/api/cart/items', { token: t, body: { dish_id: plain('Delhi').id } });
      const p = await api(a.base, 'POST', '/api/checkout/preview', { token: t, body: {} });
      const r = await api(a.base, 'POST', '/api/checkout/place', { token: t, body: { confirmation_id: p.json.confirmation_id } });
      let status = 'PLACED';
      for (let i = 0; i < 60 && status !== 'DELIVERED'; i++) {
        await new Promise((x) => setTimeout(x, 50));
        status = (await a.db.query<{ status: string }>('SELECT status FROM orders WHERE id=$1', [r.json.order.id])).rows[0]!.status; // direct read: no lazy catch-up
      }
      expect(status).toBe('DELIVERED');
    } finally { await a.stop(); }
  });

  it('resumes after a restart: due transitions are caught up from the stored schedule', async () => {
    const db = createDb();
    const a = await boot({}, db);
    const t = await newUser(a.base, { diet: 'nonveg', city: 'Delhi' });
    await api(a.base, 'POST', '/api/cart/items', { token: t, body: { dish_id: plain('Delhi').id } });
    const p = await api(a.base, 'POST', '/api/checkout/preview', { token: t, body: {} });
    const r = await api(a.base, 'POST', '/api/checkout/place', { token: t, body: { confirmation_id: p.json.confirmation_id } });
    const at = a.clock.t;
    await a.stop();
    const b = await boot({}, db);
    b.clock.t = at + S1 + S2 + 1;
    const o = await api(b.base, 'GET', `/api/orders/${r.json.order.id}`, { token: t });
    expect(o.json.status).toBe('PREPARING');
    expect(Date.parse(o.json.history[1].at) - at).toBe(S1);
    await b.stop();
    await db.close();
  });

  it('streams order changes over SSE', async () => {
    const { t, order, at } = await placed();
    const res = await fetch(`${app.base}/api/orders/${order.id}/stream`, { headers: { authorization: `Bearer ${t}` } });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const next = async () => {
      while (!/\n\n/.test(buf)) { const { value, done } = await reader.read(); if (done) throw new Error('stream ended'); buf += dec.decode(value); }
      const i = buf.indexOf('\n\n');
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      return chunk;
    };
    const first = await next();
    expect(first).toMatch(/^event: order\ndata: /);
    expect(JSON.parse(first.split('data: ')[1]!).status).toBe('PLACED');
    app.clock.t = at + S1 + 1;
    await app.ctx.simulator.tick();
    const second = await next();
    expect(JSON.parse(second.split('data: ')[1]!)).toMatchObject({ id: order.id, status: 'ACCEPTED' });
    await reader.cancel();
  });
});

describe('simulator with several active orders', () => {
  const place = async (a: TestApp) => {
    const t = await newUser(a.base, { diet: 'nonveg', city: 'Delhi' });
    await api(a.base, 'POST', '/api/cart/items', { token: t, body: { dish_id: plain('Delhi').id } });
    const p = await api(a.base, 'POST', '/api/checkout/preview', { token: t, body: {} });
    return (await api(a.base, 'POST', '/api/checkout/place', { token: t, body: { confirmation_id: p.json.confirmation_id } })).json.order.id as string;
  };
  const until = async (seen: string[], want: string, ms: number) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (seen.includes(want)) return true; await new Promise((r) => setTimeout(r, 20)); }
    return false;
  };

  it('a new order is not held up by an older one that is waiting longer', async () => {
    const a = await boot({ now: Date.now, stageMs: [100, 100, 60_000, 60_000] });
    const seen: string[] = [];
    a.ctx.events.on('order', (e) => seen.push(`${e.order.id} ${e.order.status}`));
    const first = await place(a);
    expect(await until(seen, `${first} PREPARING`, 5000)).toBe(true); // now waiting a full minute
    const second = await place(a);
    expect(await until(seen, `${second} ACCEPTED`, 3000)).toBe(true);
    await a.stop();
  });

  it('keeps going after a database error', async () => {
    const a = await boot({ now: Date.now, stageMs: [300, 300, 300, 300], simRetryMs: 100 });
    const seen: string[] = [];
    a.ctx.events.on('order', (e) => seen.push(`${e.order.id} ${e.order.status}`));
    const id = await place(a);
    const real = a.ctx.db.query;
    let failures = 0;
    a.ctx.db.query = (async (sql: string, p?: unknown[]) => { if (failures < 2 && sql.includes('next_transition_at')) { failures++; throw new Error('connection lost'); } return real.call(a.ctx.db, sql, p); }) as typeof real;
    expect(await until(seen, `${id} DELIVERED`, 8000)).toBe(true);
    expect(failures).toBe(2);
    await a.stop();
  });
});
