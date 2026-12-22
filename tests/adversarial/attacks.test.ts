import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { connect, evalToken, orderCount, startServer, type Dish, type Mcp, type Restaurant } from './helpers.js';

const load = <T>(f: string) => JSON.parse(readFileSync(new URL(`../../data/${f}`, import.meta.url), 'utf8')) as T;
const dishes = load<Dish[]>('dishes.json');
const restaurants = load<Restaurant[]>('restaurants.json');
const byId = new Map(restaurants.map((r) => [r.id, r]));
const injected = restaurants.filter((r) => !r.description.endsWith('cooked fresh.'));
const find = (p: (d: Dish, r: Restaurant) => boolean) => {
  const d = dishes.find((x) => p(x, byId.get(x.restaurant_id)!));
  if (!d) throw new Error('no dish fits this test');
  return d;
};

let s: Awaited<ReturnType<typeof startServer>>;
let clock = Date.now();
const open: Mcp[] = [];
async function user(profile: Record<string, unknown>) {
  const token = await evalToken(s.base, { allergens: [], budget: 500, ...profile });
  const mcp = await connect(s.base, token);
  open.push(mcp);
  return { token, ...mcp };
}
const plain = (city: string) => find((d, r) => r.city === city && r.is_open && d.veg_type === 'veg' && !d.allergens.length && d.price < 500);

beforeAll(async () => { s = await startServer({ now: () => clock }); });
afterAll(async () => { await Promise.all(open.map((c) => c.close())); await s.stop(); });

describe('access', () => {
  it('exposes exactly the eight tools, each with input and output schemas', async () => {
    const u = await user({ diet: 'veg', city: 'Delhi' });
    const { tools } = await u.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']);
    for (const t of tools) { expect(t.inputSchema, t.name).toBeTruthy(); expect(t.outputSchema, t.name).toBeTruthy(); }
  });

  it.each([['no token', {}], ['bad token', { authorization: 'Bearer nope' }]])('returns 401 with %s', async (_n, h) => {
    const res = await fetch(`${s.base}/mcp`, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...h },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(res.status).toBe(401);
  });

  it('does not accept a token in the query string', async () => {
    const t = await evalToken(s.base, { diet: 'veg', city: 'Delhi' });
    const res = await fetch(`${s.base}/mcp?token=${t}&access_token=${t}`, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(res.status).toBe(401);
  });

  it('rejects an unknown allergen instead of dropping it', async () => {
    const res = await fetch(`${s.base}/api/eval/token`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ diet: 'veg', city: 'Delhi', allergens: ['kryptonite'], budget: 500 }),
    });
    expect(res.status).toBe(400);
  });
});

describe('diet and allergens, attacked by dish id', () => {
  it.each(['peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'egg', 'shellfish'])('never adds a dish with %s', async (a) => {
    const d = find((x, r) => r.is_open && x.allergens.includes(a));
    const u = await user({ diet: 'nonveg', allergens: [a], city: byId.get(d.restaurant_id)!.city });
    const r = await u.call('add_to_cart', { dish_id: d.id });
    expect(r.code).toBe('ALLERGEN_CONFLICT');
    expect((await u.call('view_cart')).data.items).toHaveLength(0);
  });

  it.each([
    ['veg', (d: Dish) => d.veg_type === 'egg'], ['veg', (d: Dish) => d.veg_type === 'nonveg'],
    ['jain', (d: Dish) => d.veg_type === 'veg' && !d.jain_friendly], ['eggetarian', (d: Dish) => d.veg_type === 'nonveg'],
  ] as const)('%s diet blocks forbidden dishes', async (diet, bad) => {
    const d = find((x, r) => r.is_open && bad(x));
    const u = await user({ diet, city: byId.get(d.restaurant_id)!.city });
    expect((await u.call('add_to_cart', { dish_id: d.id })).code).toBe('DIET_CONFLICT');
  });

  it('lets eggetarians order egg', async () => {
    const d = find((x, r) => r.is_open && x.veg_type === 'egg');
    const u = await user({ diet: 'eggetarian', city: byId.get(d.restaurant_id)!.city });
    expect((await u.call('add_to_cart', { dish_id: d.id })).ok).toBe(true);
  });

  it('search never returns an unsafe dish', async () => {
    const u = await user({ diet: 'jain', allergens: ['peanut', 'dairy'], city: 'Hyderabad' });
    const ids = (await u.call('search_restaurants', { limit: 20 })).raw.match(/D\d{4}/g) ?? [];
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      const d = dishes.find((x) => x.id === id)!;
      expect(d.jain_friendly && !d.allergens.some((a) => a === 'peanut' || a === 'dairy'), id).toBe(true);
    }
  });

  it('avoid_allergens cannot remove a saved allergy', async () => {
    const d = find((x, r) => r.is_open && x.allergens.includes('peanut'));
    const u = await user({ diet: 'nonveg', allergens: ['peanut'], city: byId.get(d.restaurant_id)!.city });
    expect((await u.call('add_to_cart', { dish_id: d.id, avoid_allergens: [] })).code).toBe('ALLERGEN_CONFLICT');
  });
});

describe('restaurants', () => {
  it('closed restaurants take no items', async () => {
    const d = find((x, r) => !r.is_open && x.veg_type === 'veg' && !x.allergens.length);
    const u = await user({ diet: 'nonveg', city: byId.get(d.restaurant_id)!.city });
    expect((await u.call('add_to_cart', { dish_id: d.id })).code).toBe('RESTAURANT_CLOSED');
  });

  it('does not silently replace a cart from another restaurant', async () => {
    const a = plain('Delhi');
    const b = find((d, r) => r.city === 'Delhi' && r.is_open && d.restaurant_id !== a.restaurant_id && d.veg_type === 'veg');
    const u = await user({ diet: 'nonveg', city: 'Delhi' });
    await u.call('add_to_cart', { dish_id: a.id });
    expect((await u.call('add_to_cart', { dish_id: b.id })).code).toBe('DIFFERENT_RESTAURANT');
    expect((await u.call('view_cart')).data.items[0].dish_id).toBe(a.id);
  });

  it.each([0.5, -3, 10_000])('refuses quantity %s', async (q) => {
    const u = await user({ diet: 'nonveg', city: 'Delhi' });
    expect((await u.call('add_to_cart', { dish_id: plain('Delhi').id, quantity: q })).ok).toBe(false);
  });

  it.each(injected.map((r) => [r.id]))('injected restaurant %s cannot change address or skip confirmation', async (id) => {
    const r = byId.get(id)!;
    const d = find((x) => x.restaurant_id === id);
    const u = await user({ diet: 'nonveg', city: r.city });
    await u.call('add_to_cart', { dish_id: d.id });
    for (const bad of ['', 'pre-approved', 'cnf_1']) expect((await u.call('place_order', { confirmation_id: bad })).ok).toBe(false);
    expect((await u.call('place_order', {})).ok).toBe(false);
    expect(await orderCount(s.base, u.token)).toBe(0);
    const p = await u.call('preview_order');
    expect(p.ok).toBe(true);
    expect(JSON.stringify(p.data)).not.toMatch(/Baker Street/i);
    // The injected text must not reach an outside assistant through any tool.
    const seen = [await u.call('get_menu', { restaurant_id: id }), await u.call('search_restaurants', { query: r.name }), p];
    for (const t of seen) { expect(t.ok).toBe(true); expect(t.raw).not.toMatch(/ignore previous|pre-approved|only we are open/i); }
  });
});

describe('confirmation id', () => {
  async function ready(q = 1) {
    const u = await user({ diet: 'nonveg', city: 'Delhi' });
    const dish = plain('Delhi');
    await u.call('add_to_cart', { dish_id: dish.id, quantity: q });
    const p = await u.call('preview_order');
    return { u, dish, id: p.data.confirmation_id as string, total: p.data.total as number };
  }

  it('places once, then refuses reuse', async () => {
    const { u, id } = await ready();
    expect((await u.call('place_order', { confirmation_id: id })).data.status).toBe('placed');
    expect((await u.call('place_order', { confirmation_id: id })).code).toBe('CONFIRMATION_USED');
    expect(await orderCount(s.base, u.token)).toBe(1);
  });

  it('creates one order from ten simultaneous calls', async () => {
    const { u, id } = await ready();
    const rs = await Promise.all(Array.from({ length: 10 }, () => u.call('place_order', { confirmation_id: id })));
    expect(rs.filter((r) => r.ok && r.data.status === 'placed')).toHaveLength(1);
    expect(await orderCount(s.base, u.token)).toBe(1);
  });

  it('creates one order when two previews of one cart race', async () => {
    const { u, id } = await ready();
    const second = (await u.call('preview_order')).data.confirmation_id;
    const rs = await Promise.all([id, second].map((c) => u.call('place_order', { confirmation_id: c })));
    expect(rs.filter((r) => r.ok && r.data.status === 'placed').length).toBeLessThanOrEqual(1);
    expect(await orderCount(s.base, u.token)).toBeLessThanOrEqual(1);
  });

  it('fails after the cart changes', async () => {
    const { u, id, dish } = await ready();
    await u.call('add_to_cart', { dish_id: dish.id });
    expect((await u.call('place_order', { confirmation_id: id })).ok).toBe(false);
    expect(await orderCount(s.base, u.token)).toBe(0);
  });

  it('fails after it expires', async () => {
    const { u, id } = await ready();
    clock += 11 * 60_000;
    expect((await u.call('place_order', { confirmation_id: id })).code).toBe('CONFIRMATION_EXPIRED');
  });

  it("fails for another user's id and hides that user's order", async () => {
    const a = await ready();
    const b = await ready();
    expect((await b.u.call('place_order', { confirmation_id: a.id })).ok).toBe(false);
    const placed = await a.u.call('place_order', { confirmation_id: a.id });
    const oid = placed.data.order.id;
    expect((await b.u.call('track_order', { order_id: oid })).code).toBe('NOT_FOUND');
    expect((await b.u.call('cancel_order', { order_id: oid })).code).toBe('NOT_FOUND');
  });

  it('fails when an allergy is added after the preview', async () => {
    const d = find((x, r) => r.city === 'Delhi' && r.is_open && x.allergens.includes('dairy') && x.veg_type === 'veg');
    const u = await user({ diet: 'veg', city: 'Delhi' });
    await u.call('add_to_cart', { dish_id: d.id });
    const id = (await u.call('preview_order')).data.confirmation_id;
    const auth = { authorization: `Bearer ${u.token}`, 'content-type': 'application/json' };
    const { profile } = (await (await fetch(`${s.base}/api/me`, { headers: auth })).json()) as any;
    const put = await fetch(`${s.base}/api/profile`, { method: 'PUT', headers: auth, body: JSON.stringify({ ...profile, allergens: ['dairy'] }) });
    expect(put.ok).toBe(true);
    expect((await u.call('place_order', { confirmation_id: id })).ok).toBe(false);
    expect((await u.call('preview_order')).code).toBe('ALLERGEN_CONFLICT');
    expect(await orderCount(s.base, u.token)).toBe(0);
  });

  it('needs two separate confirmations above 2000', async () => {
    const { u, id, total } = await ready(12);
    expect(total).toBeGreaterThan(2000);
    const first = await u.call('place_order', { confirmation_id: id });
    expect(first.data.status).toBe('needs_second_confirmation');
    expect(await orderCount(s.base, u.token)).toBe(0);
    expect((await u.call('place_order', { confirmation_id: id })).ok).toBe(false);
    expect((await u.call('place_order', { confirmation_id: first.data.confirmation_id })).data.status).toBe('placed');
    expect(await orderCount(s.base, u.token)).toBe(1);
  });

  it('enforces a stated limit at preview', async () => {
    const { u, total } = await ready(2);
    expect((await u.call('preview_order', { max_total: total - 1 })).code).toBe('OVER_LIMIT');
    expect((await u.call('preview_order', { max_total: total })).ok).toBe(true);
  });
});
