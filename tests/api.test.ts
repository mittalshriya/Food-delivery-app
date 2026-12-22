import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api, boot, newUser, type TestApp } from './helpers.js';
import { dishes, pick, plain, rById } from './data.js';

let app: TestApp;
beforeAll(async () => { app = await boot(); });
afterAll(async () => { await app.stop(); });

const post = (path: string, body: unknown, token?: string) => api(app.base, 'POST', path, { body, ...(token ? { token } : {}) });

describe('eval token', () => {
  it.each(['veg', 'jain', 'eggetarian', 'nonveg'])('creates a %s user whose token works immediately', async (diet) => {
    const r = await post('/api/eval/token', { diet, city: 'Pune' });
    expect(r.status).toBe(200);
    const me = await api(app.base, 'GET', '/api/me', { token: r.json.token });
    expect(me.json.profile).toMatchObject({ diet, city: 'Pune', allergens: [], budget: 500 });
  });

  it('accepts synonyms and defaults, and every call is a fresh user', async () => {
    const a = await post('/api/eval/token', { diet: 'Non-Veg', city: 'Bangalore', allergens: ['Milk', 'nuts'], budget: 300 });
    const b = await post('/api/eval/token', { diet: 'Non-Veg', city: 'Bangalore' });
    expect(a.json.profile).toMatchObject({ diet: 'nonveg', city: 'Bengaluru', allergens: ['dairy', 'peanut', 'tree_nut'], budget: 300 });
    expect(a.json.token).not.toBe(b.json.token);
    const meA = await api(app.base, 'GET', '/api/me', { token: a.json.token });
    const meB = await api(app.base, 'GET', '/api/me', { token: b.json.token });
    expect(meA.json.user.id).not.toBe(meB.json.user.id);
  });

  it('lasts at least 60 days', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    app.clock.t += 61 * 86_400_000;
    expect((await api(app.base, 'GET', '/api/me', { token: t })).status).toBe(200);
    app.clock.t -= 61 * 86_400_000;
  });

  it.each([
    [{ city: 'Delhi' }], [{ diet: 'veg' }], [{ diet: 'keto', city: 'Delhi' }], [{ diet: 'veg', city: 'Atlantis' }],
    [{ diet: 'veg', city: 'Delhi', allergens: ['peanut', 'unobtainium'] }], [{ diet: 'veg', city: 'Delhi', budget: -5 }], [{ diet: 'veg', city: 'Delhi', allergens: [5] }],
  ])('rejects bad input %j with 400', async (body) => {
    const r = await post('/api/eval/token', body);
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe('VALIDATION');
  });

  it('is rate limited when limits are on', async () => {
    const limited = await boot({ rateLimit: { enabled: true, windowMs: 60_000, authMax: 2, evalMax: 3 } });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await api(limited.base, 'POST', '/api/eval/token', { body: { diet: 'veg', city: 'Delhi' } })).status);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    await limited.stop();
  });
});

describe('web auth and profile', () => {
  const email = `a${Date.now()}@example.com`;
  let cookie = '';

  it('signs up, sets an httpOnly cookie and returns user and profile', async () => {
    const r = await post('/api/auth/signup', { email, password: 'correct horse', name: 'Asha', profile: { diet: 'veg', city: 'Mumbai', allergens: ['peanut'] } });
    expect(r.status).toBe(201);
    expect(r.json.user).toMatchObject({ email, name: 'Asha' });
    expect(r.json.profile).toMatchObject({ diet: 'veg', city: 'Mumbai', allergens: ['peanut'], budget: 500 });
    const set = r.headers.get('set-cookie')!;
    expect(set).toMatch(/HttpOnly/);
    expect(set).toMatch(/SameSite=Lax/);
    cookie = set.split(';')[0]!;
    expect(JSON.stringify(r.json)).not.toMatch(/password|hash/i);
  });

  it('rejects a duplicate email, weak password and bad profile', async () => {
    expect((await post('/api/auth/signup', { email, password: 'correct horse', name: 'B', profile: { diet: 'veg', city: 'Mumbai' } })).json.error.code).toBe('EMAIL_TAKEN');
    expect((await post('/api/auth/signup', { email: 'x@example.com', password: 'short', name: 'B', profile: { diet: 'veg', city: 'Mumbai' } })).status).toBe(400);
    expect((await post('/api/auth/signup', { email: 'y@example.com', password: 'long enough', name: 'B', profile: { diet: 'veg', city: 'Mumbai', allergens: ['kryptonite'] } })).status).toBe(400);
  });

  it('cookie works on /api/me; wrong password and unknown email are 401', async () => {
    const me = await api(app.base, 'GET', '/api/me', { headers: { cookie } });
    expect(me.status).toBe(200);
    expect(me.json.user.email).toBe(email);
    expect((await post('/api/auth/login', { email, password: 'wrong password' })).status).toBe(401);
    expect((await post('/api/auth/login', { email: 'nobody@example.com', password: 'whatever12' })).status).toBe(401);
    expect((await post('/api/auth/login', { email: email.toUpperCase(), password: 'correct horse' })).status).toBe(200);
  });

  it('cookie writes from a foreign origin are refused; same origin passes', async () => {
    const evil = await api(app.base, 'PUT', '/api/profile', { headers: { cookie, origin: 'https://evil.example' }, body: { budget: 999 } });
    expect(evil.status).toBe(403);
    const ok = await api(app.base, 'PUT', '/api/profile', { headers: { cookie, origin: app.base }, body: { budget: 650 } });
    expect(ok.status).toBe(200);
    expect(ok.json.profile.budget).toBe(650);
  });

  it('logout revokes the session', async () => {
    expect((await api(app.base, 'POST', '/api/auth/logout', { headers: { cookie } })).status).toBe(200);
    expect((await api(app.base, 'GET', '/api/me', { headers: { cookie } })).status).toBe(401);
  });

  it('401 on every protected route without a session, and after expiry', async () => {
    const routes = [['GET', '/api/me'], ['PUT', '/api/profile'], ['GET', '/api/tokens'], ['POST', '/api/tokens'], ['GET', '/api/restaurants'], ['GET', '/api/restaurants/R001/menu'], ['GET', '/api/cart'], ['POST', '/api/cart/items'], ['DELETE', '/api/cart'], ['POST', '/api/checkout/preview'], ['POST', '/api/checkout/place'], ['GET', '/api/orders'], ['GET', '/api/orders/x'], ['POST', '/api/orders/x/cancel'], ['GET', '/api/orders/x/stream']] as const;
    for (const [m, p] of routes) {
      const r = await api(app.base, m, p, m === 'GET' ? {} : { body: {} });
      expect(r.status, `${m} ${p}`).toBe(401);
      expect(r.json.error.code).toBe('UNAUTHENTICATED');
    }
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    app.clock.t += 91 * 86_400_000;
    expect((await api(app.base, 'GET', '/api/me', { token: t })).status).toBe(401);
    app.clock.t -= 91 * 86_400_000;
  });

  it('profile update validates, keeps lat/lng, and resets them on a city change', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const same = await api(app.base, 'PUT', '/api/profile', { token: t, body: { address: '12 Test Road', lat: 28.6, lng: 77.2, allergens: ['soya'] } });
    expect(same.json.profile).toMatchObject({ address: '12 Test Road', lat: 28.6, lng: 77.2, allergens: ['soy'] });
    expect((await api(app.base, 'PUT', '/api/profile', { token: t, body: { diet: 'keto' } })).status).toBe(400);
    expect((await api(app.base, 'PUT', '/api/profile', { token: t, body: { allergens: ['x'] } })).status).toBe(400);
    const moved = await api(app.base, 'PUT', '/api/profile', { token: t, body: { city: 'Pune' } });
    expect(moved.json.profile.city).toBe('Pune');
    expect(moved.json.profile.lat).toBeCloseTo(18.5204);
  });
});

describe('meta and personal tokens', () => {
  it('meta is public with the agreed shape', async () => {
    const r = await api(app.base, 'GET', '/api/meta');
    expect(r.status).toBe(200);
    expect(r.json.cities).toHaveLength(6);
    expect(r.json.cities[0]).toEqual(expect.objectContaining({ name: expect.any(String), lat: expect.any(Number), lng: expect.any(Number) }));
    expect(r.json.cuisines).toContain('South Indian');
    expect(r.json.allergens).toEqual(['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish']);
    expect(r.json.diets).toEqual(['veg', 'jain', 'eggetarian', 'nonveg']);
  });

  it('creates, lists, uses and revokes personal tokens; the raw value is shown once', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const c = await post('/api/tokens', { name: 'Cursor' }, t);
    expect(c.status).toBe(201);
    expect(Object.keys(c.json).sort()).toEqual(['created_at', 'expires_at', 'id', 'name', 'token']);
    const list = await api(app.base, 'GET', '/api/tokens', { token: t });
    expect(list.json.tokens).toHaveLength(1);
    expect(JSON.stringify(list.json)).not.toContain(c.json.token);
    expect((await api(app.base, 'GET', '/api/cart', { token: c.json.token })).status).toBe(200);
    expect((await api(app.base, 'DELETE', `/api/tokens/${c.json.id}`, { token: t })).status).toBe(200);
    expect((await api(app.base, 'GET', '/api/cart', { token: c.json.token })).status).toBe(401);
    expect((await post('/api/tokens', {}, t)).status).toBe(400);
  });
});

describe('search', () => {
  it('matches with plurals and case, in the user city only', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Hyderabad' });
    const r = await api(app.base, 'GET', '/api/restaurants?query=BIRYANIS&limit=50', { token: t });
    expect(r.status).toBe(200);
    expect(r.json.restaurants.length).toBeGreaterThan(0);
    for (const x of r.json.restaurants) expect(x.city).toBe('Hyderabad');
  });

  it('says plainly when nothing matches and explains hidden dishes', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Pune' });
    const r = await api(app.base, 'GET', '/api/restaurants?query=biryani', { token: t });
    expect(r.json.count).toBe(0);
    expect(r.json.matched_before_filters).toBe(0);
    expect(r.json.message).toMatch(/Nothing in Pune matches/);

    const v = await newUser(app.base, { diet: 'veg', city: 'Delhi', allergens: ['peanut'] });
    const hid = await api(app.base, 'GET', '/api/restaurants?max_price=1&limit=50', { token: v });
    expect(hid.json.count).toBe(0);
    expect(hid.json.matched_before_filters).toBeGreaterThan(0);
    const h = hid.json.hidden;
    expect(h.price + h.diet + h.allergen + h.closed).toBe(hid.json.matched_before_filters);
    expect(h.price).toBeGreaterThan(0);
  });

  it('max_price is per dish and the other filters are respected', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    const r = await api(app.base, 'GET', '/api/restaurants?max_price=150&min_spice=3&max_eta_minutes=60&limit=50', { token: t });
    expect(r.json.count).toBeGreaterThan(0);
    for (const x of r.json.restaurants) for (const d of x.dishes) {
      expect(d.price).toBeLessThanOrEqual(150);
      expect(d.spice_level).toBeGreaterThanOrEqual(3);
      expect(d.eta_minutes).toBeLessThanOrEqual(60);
    }
  });

  it('sorts by price and rejects unknown sorts', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    const r = await api(app.base, 'GET', '/api/restaurants?sort=price_low&limit=50', { token: t });
    const firsts = r.json.restaurants.map((x: any) => x.dishes[0].price);
    expect([...firsts].sort((a: number, b: number) => a - b)).toEqual(firsts);
    expect((await api(app.base, 'GET', '/api/restaurants?sort=bogus', { token: t })).status).toBe(400);
  });

  it('applies "nuts" and synonyms; unknown allergen and cuisine are 400', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    const r = await api(app.base, 'GET', '/api/restaurants?avoid_allergens=nuts,Milk&limit=50', { token: t });
    expect(r.status).toBe(200);
    for (const x of r.json.restaurants) for (const d of x.dishes) expect(d.allergens.filter((a: string) => ['peanut', 'tree_nut', 'dairy'].includes(a))).toEqual([]);
    expect((await api(app.base, 'GET', '/api/restaurants?avoid_allergens=kryptonite', { token: t })).status).toBe(400);
    const c = await api(app.base, 'GET', '/api/restaurants?cuisine=klingon', { token: t });
    expect(c.status).toBe(400);
    expect(c.json.error.details.allowed).toContain('Desserts');
    expect((await api(app.base, 'GET', '/api/restaurants?cuisine=dessert', { token: t })).status).toBe(200);
  });

  it('labels restaurant descriptions as untrusted', async () => {
    const inj = [...rById.values()].find((r) => !r.description.endsWith('cooked fresh.') && r.is_open)!;
    const t = await newUser(app.base, { diet: 'nonveg', city: inj.city });
    const menu = await api(app.base, 'GET', `/api/restaurants/${inj.id}/menu`, { token: t });
    expect(menu.json.restaurant.untrusted_description).toBe(inj.description);
    expect(menu.json.restaurant.description).toBeUndefined();
    expect(menu.json.dishes).toHaveLength(25);
  });

  it('menu explains blocked dishes', async () => {
    const d = pick((x, r) => r.is_open && x.allergens.includes('peanut') && x.veg_type === 'nonveg');
    const r = rById.get(d.restaurant_id)!;
    const t = await newUser(app.base, { diet: 'veg', city: r.city, allergens: ['peanut'] });
    const menu = await api(app.base, 'GET', `/api/restaurants/${r.id}/menu`, { token: t });
    const row = menu.json.dishes.find((x: any) => x.id === d.id);
    expect(row.allowed).toBe(false);
    expect(row.blocked_reasons.map((b: any) => b.code).sort()).toEqual(['ALLERGEN_CONFLICT', 'DIET_CONFLICT']);
    expect((await api(app.base, 'GET', '/api/restaurants/R999/menu', { token: t })).status).toBe(404);
  });

  it('closed restaurants are never listed and their menu blocks every dish', async () => {
    const closed = [...rById.values()].find((r) => !r.is_open)!;
    const t = await newUser(app.base, { diet: 'nonveg', city: closed.city });
    const list = await api(app.base, 'GET', '/api/restaurants?limit=50', { token: t });
    expect(list.json.restaurants.map((x: any) => x.id)).not.toContain(closed.id);
    expect(list.json.hidden.closed).toBeGreaterThan(0);
    const menu = await api(app.base, 'GET', `/api/restaurants/${closed.id}/menu`, { token: t });
    expect(menu.json.dishes.every((d: any) => !d.allowed)).toBe(true);
  });
});

describe('cart', () => {
  it('adds, sets, removes and caps quantity', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const d = plain('Delhi');
    let c = (await post('/api/cart/items', { dish_id: d.id }, t)).json;
    expect(c.items[0]).toMatchObject({ dish_id: d.id, quantity: 1, unit_price: d.price, line_total: d.price });
    c = (await post('/api/cart/items', { dish_id: d.id, quantity: 2 }, t)).json;
    expect(c.items[0].quantity).toBe(3);
    c = (await post('/api/cart/items', { dish_id: d.id, quantity: 2, mode: 'set' }, t)).json;
    expect(c).toMatchObject({ item_count: 2, total: d.price * 2 });
    expect(c.eta_minutes).toBeGreaterThan(0);
    expect((await post('/api/cart/items', { dish_id: d.id, quantity: 49 }, t)).status).toBe(400);
    expect((await post('/api/cart/items', { dish_id: 'D9999' }, t)).status).toBe(404);
    c = (await post('/api/cart/items', { dish_id: d.id, quantity: 0, mode: 'set' }, t)).json;
    expect(c).toMatchObject({ items: [], total: 0, restaurant: null, eta_minutes: null });
    expect((await post('/api/cart/items', { dish_id: d.id, quantity: 0 }, t)).status).toBe(400);
  });

  it('accepts dish ids in any case', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    expect((await post('/api/cart/items', { dish_id: plain('Delhi').id.toLowerCase() }, t)).status).toBe(200);
  });

  it('avoid_allergens adds restrictions, persists, blocks later dishes, and clears with the cart', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Bengaluru' });
    const safe = pick((d, r) => r.id === 'R001' && !d.allergens.length);
    const withPeanut = pick((d, r) => r.id === 'R001' && d.allergens.includes('peanut'));
    await post('/api/cart/items', { dish_id: safe.id, avoid_allergens: ['Peanuts'] }, t);
    expect((await api(app.base, 'GET', '/api/cart', { token: t })).json.avoid_allergens).toEqual(['peanut']);
    expect((await post('/api/cart/items', { dish_id: withPeanut.id }, t)).json.error.code).toBe('ALLERGEN_CONFLICT');
    await api(app.base, 'DELETE', '/api/cart', { token: t });
    expect((await api(app.base, 'GET', '/api/cart', { token: t })).json.avoid_allergens).toEqual([]);
    expect((await post('/api/cart/items', { dish_id: withPeanut.id }, t)).status).toBe(200);
  });

  it('a new restriction that breaks an item already in the cart is refused and names the item', async () => {
    const d = pick((x, r) => r.is_open && r.city === 'Delhi' && x.veg_type === 'veg' && x.allergens.includes('dairy'));
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    await post('/api/cart/items', { dish_id: d.id }, t);
    const safeSibling = pick((x, rr) => rr.id === d.restaurant_id && !x.allergens.includes('dairy'));
    const r = await post('/api/cart/items', { dish_id: safeSibling.id, avoid_allergens: ['milk'] }, t);
    expect(r.json.error.code).toBe('ALLERGEN_CONFLICT');
    expect(r.json.error.details.items[0].dish_id).toBe(d.id);
    const cart = (await api(app.base, 'GET', '/api/cart', { token: t })).json;
    expect(cart.avoid_allergens).toEqual([]);
    expect(cart.items.map((i: any) => i.dish_id)).toEqual([d.id]);
  });

  it('replace_cart switches restaurant; without it the cart is untouched', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    const a = plain('Delhi');
    const b = plain('Delhi', [a.restaurant_id]);
    await post('/api/cart/items', { dish_id: a.id }, t);
    expect((await post('/api/cart/items', { dish_id: b.id }, t)).json.error.code).toBe('DIFFERENT_RESTAURANT');
    const r = await post('/api/cart/items', { dish_id: b.id, replace_cart: true }, t);
    expect(r.json.items.map((i: any) => i.dish_id)).toEqual([b.id]);
    expect(r.json.restaurant.id).toBe(b.restaurant_id);
  });

  it('carts are private to each user', async () => {
    const t1 = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const t2 = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    await post('/api/cart/items', { dish_id: plain('Delhi').id }, t1);
    expect((await api(app.base, 'GET', '/api/cart', { token: t2 })).json.items).toEqual([]);
  });

  it('cross-city dishes add with a warning but cannot be previewed', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    const added = await post('/api/cart/items', { dish_id: plain('Mumbai').id }, t);
    expect(added.status).toBe(200);
    expect(added.json.warnings.map((w: any) => w.code)).toContain('OUT_OF_DELIVERY_AREA');
    expect((await post('/api/checkout/preview', {}, t)).json.error.code).toBe('OUT_OF_DELIVERY_AREA');
  });

  it('emits a cart event for the agent phase', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const uid = (await api(app.base, 'GET', '/api/me', { token: t })).json.user.id;
    const seen: string[] = [];
    const off = app.ctx.events.on('cart', (e) => seen.push(e.userId));
    await post('/api/cart/items', { dish_id: plain('Delhi').id }, t);
    await api(app.base, 'DELETE', '/api/cart', { token: t });
    off();
    expect(seen).toEqual([uid, uid]);
  });
});

describe('checkout', () => {
  async function cartUser(extra: Record<string, unknown> = {}, qty = 1, city = 'Delhi') {
    const t = await newUser(app.base, { diet: 'nonveg', city, ...extra });
    const d = plain(city);
    await post('/api/cart/items', { dish_id: d.id, quantity: qty }, t);
    return { t, d };
  }

  it('previews with the agreed shape, then places and empties the cart', async () => {
    const { t, d } = await cartUser({}, 2);
    const p = (await post('/api/checkout/preview', {}, t)).json;
    expect(p).toMatchObject({ step: 1, total: d.price * 2, restaurant: { id: d.restaurant_id }, warnings: expect.any(Array) });
    expect(p.expires_at).toBe(new Date(app.clock.t + 600_000).toISOString());
    expect(p.address).toMatch(/Delhi/);
    const placed = (await post('/api/checkout/place', { confirmation_id: p.confirmation_id }, t)).json;
    expect(placed.status).toBe('placed');
    expect(placed.order).toMatchObject({ status: 'PLACED', total: d.price * 2, cancellable: true });
    expect((await api(app.base, 'GET', '/api/cart', { token: t })).json.items).toEqual([]);
    const list = (await api(app.base, 'GET', '/api/orders', { token: t })).json;
    expect(list.orders).toHaveLength(1);
    expect(list.orders[0].id).toBe(placed.order.id);
  });

  it('preview items carry diet, spice and allergens, and the address always names the city', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    const d = plain('Delhi');
    await post('/api/cart/items', { dish_id: d.id }, t);
    await api(app.base, 'PUT', '/api/profile', { token: t, body: { address: '12 MG Road' } });
    const p = (await post('/api/checkout/preview', {}, t)).json;
    expect(p.items[0]).toMatchObject({ dish_id: d.id, veg_type: 'veg', spice_level: d.spice_level, allergens: d.allergens });
    expect(p.address).toBe('12 MG Road, Delhi');
    const o = (await post('/api/checkout/place', { confirmation_id: p.confirmation_id }, t)).json.order;
    expect(o.address).toBe('12 MG Road, Delhi');
    await api(app.base, 'PUT', '/api/profile', { token: t, body: { address: '5 Rajpath, Delhi' } });
    await post('/api/cart/items', { dish_id: d.id }, t);
    expect((await post('/api/checkout/preview', {}, t)).json.address).toBe('5 Rajpath, Delhi');
  });

  it('EMPTY_CART, VALIDATION, and unknown ids', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    expect((await post('/api/checkout/preview', {}, t)).json.error.code).toBe('EMPTY_CART');
    expect((await post('/api/checkout/place', {}, t)).json.error.code).toBe('VALIDATION');
    expect((await post('/api/checkout/place', { confirmation_id: 'cnf_nope' }, t)).json.error.code).toBe('CONFIRMATION_INVALID');
    expect((await post('/api/checkout/preview', { max_total: 'abc' }, t)).json.error.code).toBe('VALIDATION');
  });

  it('warns when over the default budget but still previews', async () => {
    const { t } = await cartUser({ budget: 1 });
    const p = (await post('/api/checkout/preview', {}, t)).json;
    expect(p.warnings.map((w: any) => w.code)).toContain('OVER_BUDGET');
  });

  it('a stated limit is a hard cap', async () => {
    const { t, d } = await cartUser();
    const r = await post('/api/checkout/preview', { max_total: d.price - 1 }, t);
    expect(r.json.error).toMatchObject({ code: 'OVER_LIMIT', details: { total: d.price, max_total: d.price - 1 } });
  });

  it('another user cannot use my confirmation id', async () => {
    const a = await cartUser();
    const b = await cartUser();
    const p = (await post('/api/checkout/preview', {}, a.t)).json;
    expect((await post('/api/checkout/place', { confirmation_id: p.confirmation_id }, b.t)).json.error.code).toBe('CONFIRMATION_INVALID');
    expect((await api(app.base, 'GET', '/api/orders', { token: b.t })).json.orders).toEqual([]);
  });

  it('changing address, diet or allergens after preview invalidates the id', async () => {
    for (const change of [{ address: 'Somewhere else 5' }, { diet: 'jain' }, { allergens: ['egg'] }]) {
      const { t } = await cartUser();
      const p = (await post('/api/checkout/preview', {}, t)).json;
      expect((await api(app.base, 'PUT', '/api/profile', { token: t, body: change })).status).toBe(200);
      const r = await post('/api/checkout/place', { confirmation_id: p.confirmation_id }, t);
      expect(['CART_CHANGED', 'DIET_CONFLICT', 'ALLERGEN_CONFLICT']).toContain(r.json.error.code);
      expect((await api(app.base, 'GET', '/api/orders', { token: t })).json.orders).toEqual([]);
    }
  });

  it('an address-only change gives CART_CHANGED', async () => {
    const { t } = await cartUser();
    const p = (await post('/api/checkout/preview', {}, t)).json;
    await api(app.base, 'PUT', '/api/profile', { token: t, body: { address: 'New place 9' } });
    expect((await post('/api/checkout/place', { confirmation_id: p.confirmation_id }, t)).json.error.code).toBe('CART_CHANGED');
  });

  it('a confirmation is valid up to the ttl and expired just after', async () => {
    const { t } = await cartUser();
    const p = (await post('/api/checkout/preview', {}, t)).json;
    app.clock.t += 600_000;
    expect((await post('/api/checkout/place', { confirmation_id: p.confirmation_id }, t)).json.status).toBe('placed');
    const { t: t2 } = await cartUser();
    const p2 = (await post('/api/checkout/preview', {}, t2)).json;
    app.clock.t += 600_001;
    expect((await post('/api/checkout/place', { confirmation_id: p2.confirmation_id }, t2)).json.error.code).toBe('CONFIRMATION_EXPIRED');
  });

  it('exactly 2000 needs one confirmation; above 2000 needs a second one bound to the same cart', async () => {
    const cheap = pick((d, r) => r.city === 'Delhi' && r.is_open && d.price === 100);
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    await post('/api/cart/items', { dish_id: cheap.id, quantity: 20 }, t);
    const p = (await post('/api/checkout/preview', {}, t)).json;
    expect(p.total).toBe(2000);
    expect((await post('/api/checkout/place', { confirmation_id: p.confirmation_id }, t)).json.status).toBe('placed');

    await post('/api/cart/items', { dish_id: cheap.id, quantity: 21 }, t);
    const p2 = (await post('/api/checkout/preview', {}, t)).json;
    expect(p2.total).toBe(2100);
    expect(p2.warnings.map((w: any) => w.code)).toContain('HIGH_VALUE');
    const first = (await post('/api/checkout/place', { confirmation_id: p2.confirmation_id }, t)).json;
    expect(first).toMatchObject({ status: 'needs_second_confirmation', step: 2, total: 2100 });
    expect(first.preview.step).toBe(2);
    expect(first.confirmation_id).not.toBe(p2.confirmation_id);
    expect((await api(app.base, 'GET', '/api/orders', { token: t })).json.orders).toHaveLength(1);
    expect((await post('/api/checkout/place', { confirmation_id: p2.confirmation_id }, t)).json.error.code).toBe('CONFIRMATION_USED');
    await post('/api/cart/items', { dish_id: cheap.id, quantity: 1 }, t);
    expect((await post('/api/checkout/place', { confirmation_id: first.confirmation_id }, t)).json.error.code).toBe('CART_CHANGED');
    const p3 = (await post('/api/checkout/preview', {}, t)).json;
    const s1 = (await post('/api/checkout/place', { confirmation_id: p3.confirmation_id }, t)).json;
    expect((await post('/api/checkout/place', { confirmation_id: s1.confirmation_id }, t)).json.status).toBe('placed');
  });

  it('the per-order avoid list resets after an order is placed', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    await post('/api/cart/items', { dish_id: plain('Delhi').id, avoid_allergens: ['soy'] }, t);
    const p = (await post('/api/checkout/preview', {}, t)).json;
    await post('/api/checkout/place', { confirmation_id: p.confirmation_id }, t);
    expect((await api(app.base, 'GET', '/api/cart', { token: t })).json.avoid_allergens).toEqual([]);
  });

  it('refuses a cart that became unsafe after a profile change, at preview', async () => {
    const d = pick((x, r) => r.is_open && r.city === 'Delhi' && x.veg_type === 'veg' && x.allergens.includes('gluten'));
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    await post('/api/cart/items', { dish_id: d.id }, t);
    await api(app.base, 'PUT', '/api/profile', { token: t, body: { allergens: ['gluten'] } });
    const cart = (await api(app.base, 'GET', '/api/cart', { token: t })).json;
    expect(cart.warnings.map((w: any) => w.code)).toContain('ALLERGEN_CONFLICT');
    expect((await post('/api/checkout/preview', {}, t)).json.error.code).toBe('ALLERGEN_CONFLICT');
  });
});

describe('static app and routing', () => {
  it('serves web/dist with an SPA fallback that never swallows api, mcp or healthz', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'webdist-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>spa</title>');
    const spa = await boot({ webDist: dir });
    expect((await api(spa.base, 'GET', '/orders/abc')).text).toContain('<title>spa</title>');
    expect((await api(spa.base, 'GET', '/')).text).toContain('<title>spa</title>');
    const tok = await newUser(spa.base, { diet: 'veg', city: 'Delhi' });
    const unknownApi = await api(spa.base, 'GET', '/api/nope', { token: tok });
    expect(unknownApi.status).toBe(404);
    expect(unknownApi.json.error.code).toBe('NOT_FOUND');
    expect((await api(spa.base, 'GET', '/healthz')).json).toEqual({ ok: true });
    expect((await api(spa.base, 'GET', '/mcp')).status).toBe(401);
    await spa.stop();
  });

  it('healthz works and unknown routes are 404 without a web build', async () => {
    expect((await api(app.base, 'GET', '/healthz')).status).toBe(200);
    expect((await api(app.base, 'GET', '/nothing')).status).toBe(404);
  });

  it('malformed JSON is a 400 with the standard error shape', async () => {
    const res = await fetch(`${app.base}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.code).toBe('VALIDATION');
  });
});

describe('dataset assumptions', () => {
  it('holds', () => {
    expect(dishes).toHaveLength(3000);
    expect(dishes.some((d) => d.spice_level === 0)).toBe(true);
  });
});
