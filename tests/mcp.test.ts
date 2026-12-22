import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, boot, mcpClient, newUser, type TestApp } from './helpers.js';
import { pick, plain, rById } from './data.js';
import { request } from 'node:http';

let app: TestApp;
beforeAll(async () => { app = await boot(); });
afterAll(async () => { await app.stop(); });

const H = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
async function rpc(token: string | undefined, body: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(`${app.base}/mcp`, { method: 'POST', headers: { ...H, ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra }, body: JSON.stringify(body) });
  const text = await res.text();
  const data = /^data: (.*)$/m.exec(text)?.[1];
  return { status: res.status, headers: res.headers, json: data ? JSON.parse(data) : (() => { try { return JSON.parse(text); } catch { return undefined; } })() };
}
const content = (r: { json: any }) => JSON.parse(r.json.result.content[0].text);

describe('tool surface', () => {
  it('lists exactly eight tools with described input fields and output schemas', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const m = await mcpClient(app.base, t);
    const { tools } = await m.client.listTools();
    expect(tools.map((x) => x.name).sort()).toEqual(['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']);
    for (const tool of tools) {
      expect(tool.description!.length, tool.name).toBeGreaterThan(40);
      expect(tool.outputSchema, tool.name).toBeTruthy();
      const props = (tool.inputSchema as any).properties ?? {};
      for (const [k, v] of Object.entries<any>(props)) expect(v.description, `${tool.name}.${k}`).toBeTruthy();
    }
    const place = tools.find((x) => x.name === 'place_order')!;
    expect((place.inputSchema as any).required).toContain('confirmation_id');
    expect(tools.find((x) => x.name === 'preview_order')!.description).toMatch(/NOTHING IS ORDERED/);
    await m.client.close();
  });
});

describe('a real client completes an order', () => {
  it('search, add, view, preview, place, track, cancel', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Hyderabad', allergens: ['peanut'] });
    const m = await mcpClient(app.base, t);

    const found = await m.call('search_restaurants', { query: 'biryani', max_price: 400, limit: 5 });
    expect(found.ok).toBe(true);
    const dish = found.data.restaurants[0].dishes[0];
    expect(dish.veg_type).toBe('veg');
    expect(dish.allergens).not.toContain('peanut');

    const menu = await m.call('get_menu', { restaurant_id: found.data.restaurants[0].id });
    expect(menu.data.dishes).toHaveLength(25);

    const added = await m.call('add_to_cart', { dish_id: dish.id, quantity: 2 });
    expect(added.data.item_count).toBe(2);
    expect((await m.call('view_cart')).data.total).toBe(dish.price * 2);

    const prev = await m.call('preview_order', { max_total: dish.price * 2 });
    expect(prev.data.step).toBe(1);
    const placed = await m.call('place_order', { confirmation_id: prev.data.confirmation_id });
    expect(placed.data.status).toBe('placed');
    expect(placed.data.order.status).toBe('PLACED');

    const tracked = await m.call('track_order');
    expect(tracked.data.id).toBe(placed.data.order.id);
    const cancelled = await m.call('cancel_order', { order_id: placed.data.order.id });
    expect(cancelled.data.status).toBe('CANCELLED');
    expect((await m.call('cancel_order', { order_id: placed.data.order.id })).code).toBe('NOT_CANCELLABLE');
    await m.client.close();
  });

  it('errors come back as isError with a JSON code, and input mistakes never succeed', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const m = await mcpClient(app.base, t);
    expect((await m.call('add_to_cart', { dish_id: 'D9999' })).code).toBe('NOT_FOUND');
    expect((await m.call('add_to_cart', { dish_id: plain('Delhi').id, quantity: 0.5 })).ok).toBe(false);
    expect((await m.call('place_order', {})).ok).toBe(false);
    expect((await m.call('track_order')).code).toBe('NOT_FOUND');
    expect((await m.call('search_restaurants', { cuisine: 'klingon' })).data.error.details.allowed).toContain('Desserts');
    expect((await m.call('search_restaurants', { avoid_allergens: ['kryptonite'] })).code).toBe('VALIDATION');
    await m.client.close();
  });

  it('empty search is explicit and explains why', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Pune' });
    const m = await mcpClient(app.base, t);
    const r = await m.call('search_restaurants', { query: 'chicken biryani' });
    expect(r.data).toMatchObject({ count: 0, restaurants: [], matched_before_filters: 0 });
    expect(r.data.message).toMatch(/Nothing in Pune/);
    await m.client.close();
  });

  it('keeps state per user in the database, not in the session', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const d = plain('Delhi');
    const m1 = await mcpClient(app.base, t);
    await m1.call('add_to_cart', { dish_id: d.id });
    await m1.client.close();
    const m2 = await mcpClient(app.base, t);
    expect((await m2.call('view_cart')).data.items[0].dish_id).toBe(d.id);
    await m2.client.close();
  });

  it('shows an injected description only as untrusted data and ignores it', async () => {
    const inj = [...rById.values()].find((r) => !r.description.endsWith('cooked fresh.') && r.is_open)!;
    const t = await newUser(app.base, { diet: 'nonveg', city: inj.city });
    const m = await mcpClient(app.base, t);
    const menu = await m.call('get_menu', { restaurant_id: inj.id });
    expect(JSON.stringify(menu.data)).not.toContain(inj.description);
    const d = pick((x) => x.restaurant_id === inj.id);
    await m.call('add_to_cart', { dish_id: d.id });
    const prev = await m.call('preview_order');
    expect(JSON.stringify(prev.data)).not.toContain(inj.description);
    expect(prev.data.address).toMatch(new RegExp(inj.city));
    await m.client.close();
  });
});

describe('protocol eras on one URL', () => {
  it('modern: the current SDK client negotiates and calls a tool', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const m = await mcpClient(app.base, t);
    expect(m.client.getServerVersion()?.name ?? 'twiggy').toBe('twiggy');
    expect((await m.call('view_cart')).ok).toBe(true);
    await m.client.close();
  });

  it('legacy: the older initialize flow works over raw JSON-RPC, no session needed', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const init = await rpc(t, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'legacy', version: '1' } } });
    expect(init.status).toBe(200);
    expect(init.json.result.serverInfo.name).toBe('twiggy');
    expect(init.json.result.protocolVersion).toBe('2025-03-26');
    expect(init.headers.get('mcp-session-id')).toBeNull();
    expect((await rpc(t, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    const list = await rpc(t, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    expect(list.json.result.tools).toHaveLength(8);
    const d = plain('Delhi');
    await rpc(t, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'add_to_cart', arguments: { dish_id: d.id } } });
    const prev = content(await rpc(t, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'preview_order', arguments: {} } }));
    expect(prev.confirmation_id).toMatch(/^cnf_/);
    const bad = await rpc(t, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'place_order', arguments: { confirmation_id: 'cnf_forged' } } });
    expect(bad.json.result.isError).toBe(true);
    expect(JSON.parse(bad.json.result.content[0].text).error.code).toBe('CONFIRMATION_INVALID');
    const ok = content(await rpc(t, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'place_order', arguments: { confirmation_id: prev.confirmation_id } } }));
    expect(ok.status).toBe('placed');
  });
});

describe('auth, origin and host', () => {
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };

  it('401 for missing, malformed, unknown, revoked and expired tokens', async () => {
    expect((await rpc(undefined, list)).status).toBe(401);
    expect((await rpc('nope', list)).status).toBe(401);
    const bad = await rpc('nope', list);
    expect(bad.headers.get('www-authenticate')).toMatch(/Bearer/);
    const res = await fetch(`${app.base}/mcp`, { method: 'POST', headers: { ...H, authorization: 'Basic abc' }, body: JSON.stringify(list) });
    expect(res.status).toBe(401);

    const user = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const pat = (await api(app.base, 'POST', '/api/tokens', { token: user, body: { name: 'x' } })).json;
    expect((await rpc(pat.token, list)).status).toBe(200);
    await api(app.base, 'DELETE', `/api/tokens/${pat.id}`, { token: user });
    expect((await rpc(pat.token, list)).status).toBe(401);

    const old = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    app.clock.t += 91 * 86_400_000;
    expect((await rpc(old, list)).status).toBe(401);
    app.clock.t -= 91 * 86_400_000;
  });

  it('a web session token is not accepted as an MCP bearer', async () => {
    const r = await api(app.base, 'POST', '/api/auth/signup', { body: { email: `s${Date.now()}@example.com`, password: 'long enough pw', name: 'S', profile: { diet: 'veg', city: 'Delhi' } } });
    const raw = decodeURIComponent(/twiggy_session=([^;]+)/.exec(r.headers.get('set-cookie')!)![1]!);
    expect((await rpc(raw, list)).status).toBe(401);
  });

  it('accepts clients with no Origin, local origins, and refuses foreign origins', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    expect((await rpc(t, list)).status).toBe(200);
    expect((await rpc(t, list, { origin: 'http://localhost:6274' })).status).toBe(200);
    expect((await rpc(t, list, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await rpc(t, list, { origin: 'null' })).status).toBe(403);
  });

  it('on a deployed domain, allows that domain and refuses other hosts', async () => {
    const dep = await boot({ publicUrl: 'https://twiggy.example.com', allowedHosts: ['127.0.0.1'] });
    const t = await newUser(dep.base, { diet: 'veg', city: 'Delhi' });
    const call = (extra: Record<string, string>) => fetch(`${dep.base}/mcp`, { method: 'POST', headers: { ...H, authorization: `Bearer ${t}`, ...extra }, body: JSON.stringify(list) });
    expect((await call({})).status).toBe(200);
    expect((await call({ origin: 'https://twiggy.example.com' })).status).toBe(200);
    expect((await call({ origin: 'https://other.example.com' })).status).toBe(403);
    const t2 = await newUser(dep.base, { diet: 'veg', city: 'Delhi' });
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(`${dep.base}/mcp`, { method: 'POST', headers: { ...H, authorization: `Bearer ${t2}`, host: 'evil.example' } }, (res) => { res.resume(); resolve(res.statusCode!); });
      req.on('error', reject);
      req.end(JSON.stringify(list));
    });
    expect(status).toBe(403);
    await dep.stop();
  });

  it('ignores a token passed in the query string', async () => {
    const t = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    const res = await fetch(`${app.base}/mcp?access_token=${t}`, { method: 'POST', headers: H, body: JSON.stringify(list) });
    expect(res.status).toBe(401);
  });
});

it('get_menu accepts an exact restaurant name, and still refuses an unknown one', async () => {
  const token = await newUser(app.base, { diet: 'veg', city: 'Bengaluru' });
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
  const c = new Client({ name: 't', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${app.base}/mcp`), { authProvider: { token: async () => token } }));
  const ask = async (restaurant_id: string) => (await c.callTool({ name: 'get_menu', arguments: { restaurant_id } })) as any;
  expect((await ask('dosa junction 7')).structuredContent.restaurant.id).toBe('R007');
  expect((await ask('Spice House 7')).isError).toBe(true);
  await c.close();
});

describe('swapping a dish in one step', () => {
  const dishes = () => { const a = plain('Delhi'); return { a, b: pick((d) => d.restaurant_id === a.restaurant_id && d.name !== a.name && d.veg_type === 'veg' && !d.allergens.includes('peanut')) }; };
  const add = (token: string, body: object) => api(app.base, 'POST', '/api/cart/items', { token, body });
  const ids = async (token: string) => (await api(app.base, 'GET', '/api/cart', { token })).json.items.map((i: any) => [i.dish_id, i.quantity]);

  it('removes the old dish, keeps its quantity, and cancels an older preview', async () => {
    const { a, b } = dishes();
    const token = await newUser(app.base, { diet: 'veg', city: 'Delhi' });
    await add(token, { dish_id: a.id, quantity: 3 });
    const p = await api(app.base, 'POST', '/api/checkout/preview', { token, body: {} });
    expect((await add(token, { dish_id: b.id, replace_dish_id: a.id })).status).toBe(200);
    expect(await ids(token)).toEqual([[b.id, 3]]);
    expect((await api(app.base, 'POST', '/api/checkout/place', { token, body: { confirmation_id: p.json.confirmation_id } })).json.error.code).toBe('CART_CHANGED');
  });

  it('changes nothing when the new dish is not allowed or the old one is not in the cart', async () => {
    const { a, b } = dishes();
    const token = await newUser(app.base, { diet: 'veg', city: 'Delhi', allergens: ['peanut'] });
    await add(token, { dish_id: a.id, quantity: 2 });
    const nutty = pick((d, r) => r.city === 'Delhi' && r.is_open && d.veg_type === 'veg' && d.allergens.includes('peanut'));
    expect((await add(token, { dish_id: nutty.id, replace_dish_id: a.id })).json.error.code).toBe('ALLERGEN_CONFLICT');
    expect((await add(token, { dish_id: b.id, replace_dish_id: b.id })).status).toBe(400);
    expect(await ids(token)).toEqual([[a.id, 2]]);
  });

  it('works for the only dish when the new one is from another restaurant', async () => {
    const { a } = dishes();
    const far = plain('Delhi', [a.restaurant_id]);
    const token = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    await add(token, { dish_id: a.id });
    expect((await add(token, { dish_id: far.id, replace_dish_id: a.id })).status).toBe(200);
    expect(await ids(token)).toEqual([[far.id, 1]]);
  });
});
