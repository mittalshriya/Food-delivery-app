import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/db/index.js';
import { api, boot, newUser, type TestApp } from './helpers.js';
import { plain } from './data.js';

/**
 * Runs on in-memory PGlite always, and on a real Postgres too when TEST_DATABASE_URL is set
 * (a throwaway database: the schema and seed are applied to it).
 */
const targets: [string, string | undefined][] = [['pglite', undefined]];
if (process.env.TEST_DATABASE_URL) targets.push(['postgres', process.env.TEST_DATABASE_URL]);

describe.each(targets)('place and cancel under concurrency (%s)', (_name, url) => {
  let app: TestApp;
  let db: Db;
  beforeAll(async () => { db = createDb(url); app = await boot({}, db); });
  afterAll(async () => { await app.stop(); await db.close(); });

  async function ready(qty = 1) {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    await api(app.base, 'POST', '/api/cart/items', { token: t, body: { dish_id: plain('Delhi').id, quantity: qty } });
    const p = await api(app.base, 'POST', '/api/checkout/preview', { token: t, body: {} });
    return { t, id: p.json.confirmation_id as string };
  }
  const place = (t: string, id: string) => api(app.base, 'POST', '/api/checkout/place', { token: t, body: { confirmation_id: id } });
  const orders = async (t: string) => (await api(app.base, 'GET', '/api/orders', { token: t })).json.orders as any[];

  it('creates one order from many simultaneous calls with one id', async () => {
    const { t, id } = await ready();
    const rs = await Promise.all(Array.from({ length: 12 }, () => place(t, id)));
    expect(rs.filter((r) => r.json.status === 'placed')).toHaveLength(1);
    expect(rs.filter((r) => r.json.error?.code === 'CONFIRMATION_USED')).toHaveLength(11);
    expect(await orders(t)).toHaveLength(1);
    const n = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM orders WHERE confirmation_id=$1', [id]);
    expect(n.rows[0]!.n).toBe(1);
  });

  it('creates one order when different previews of one cart race', async () => {
    const { t, id } = await ready();
    const second = (await api(app.base, 'POST', '/api/checkout/preview', { token: t, body: {} })).json.confirmation_id;
    const third = (await api(app.base, 'POST', '/api/checkout/preview', { token: t, body: {} })).json.confirmation_id;
    const rs = await Promise.all([id, second, third, id, second].map((c) => place(t, c)));
    expect(rs.filter((r) => r.json.status === 'placed')).toHaveLength(1);
    expect(await orders(t)).toHaveLength(1);
  });

  it('races between a cart edit and a place never place a stale cart', async () => {
    const { t, id } = await ready();
    const dish = plain('Delhi');
    const [a, b] = await Promise.all([
      place(t, id),
      api(app.base, 'POST', '/api/cart/items', { token: t, body: { dish_id: dish.id, quantity: 3 } }),
    ]);
    const os = await orders(t);
    if (a.json.status === 'placed') {
      expect(os).toHaveLength(1);
      expect(os[0].items[0].quantity).toBe(1); // the order holds exactly what was previewed
    } else {
      expect(a.json.error.code).toBe('CART_CHANGED');
      expect(os).toHaveLength(0);
    }
    expect(b.status).toBe(200);
  });

  it('above 2000, simultaneous first calls create exactly one second id and no order', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    await api(app.base, 'POST', '/api/cart/items', { token: t, body: { dish_id: plain('Delhi').id, quantity: 50 } });
    const p = await api(app.base, 'POST', '/api/checkout/preview', { token: t, body: {} });
    expect(p.json.total).toBeGreaterThan(2000);
    const rs = await Promise.all(Array.from({ length: 6 }, () => place(t, p.json.confirmation_id)));
    expect(rs.filter((r) => r.json.status === 'needs_second_confirmation')).toHaveLength(1);
    expect(await orders(t)).toHaveLength(0);
    const second = rs.find((r) => r.json.status === 'needs_second_confirmation')!.json.confirmation_id;
    const rs2 = await Promise.all(Array.from({ length: 6 }, () => place(t, second)));
    expect(rs2.filter((r) => r.json.status === 'placed')).toHaveLength(1);
    expect(await orders(t)).toHaveLength(1);
  });

  it('many users placing at once do not interfere', async () => {
    const users = await Promise.all(Array.from({ length: 8 }, () => ready()));
    const rs = await Promise.all(users.map((u) => place(u.t, u.id)));
    expect(rs.every((r) => r.json.status === 'placed')).toBe(true);
    const ids = new Set(rs.map((r) => r.json.order.id));
    expect(ids.size).toBe(8);
  });
});
