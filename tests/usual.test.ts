import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asksForUsual } from '../src/services/usual.js';
import { api, boot, newUser, type TestApp } from './helpers.js';
import { scriptedModel } from './mockmodel.js';
import { pick, plain } from './data.js';

const m = scriptedModel([]);
let app: TestApp;
beforeAll(async () => { app = await boot({ chatPerUserPerMin: 1000, chatDailyLimit: 1_000_000 }, undefined, m.model); });
afterAll(async () => { await app.stop(); });

async function order(token: string, lines: [string, number][], cancel = false) {
  await api(app.base, 'DELETE', '/api/cart', { token });
  for (const [dish_id, quantity] of lines) expect((await api(app.base, 'POST', '/api/cart/items', { token, body: { dish_id, quantity } })).status).toBe(200);
  const p = await api(app.base, 'POST', '/api/checkout/preview', { token, body: {} });
  const o = (await api(app.base, 'POST', '/api/checkout/place', { token, body: { confirmation_id: p.json.confirmation_id } })).json.order;
  if (cancel) await api(app.base, 'POST', `/api/orders/${o.id}/cancel`, { token });
  app.clock.t += 1000;
}
async function chat(token: string, message: string, conversation_id?: string) {
  const res = await fetch(`${app.base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ message, conversation_id }) });
  const ev = (await res.text()).split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)) as any);
  return { ev, conv: ev[0].conversation_id as string, said: ev.filter((e) => e.type === 'text').map((e) => e.delta).join('') as string };
}
const usual = async (token: string) => (await api(app.base, 'GET', '/api/usual', { token })).json.usual;
const orders = async (token: string) => (await api(app.base, 'GET', '/api/orders', { token })).json.orders as any[];

const a = plain('Delhi');
const b = plain('Delhi', [a.restaurant_id]);
const boom = () => { throw new Error('the model must not be needed'); };

describe('working out the usual', () => {
  it('needs two orders from one place, and ignores cancelled ones', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    expect(await usual(t)).toBeNull();
    await order(t, [[a.id, 2]]);
    await order(t, [[a.id, 2]], true);
    expect(await usual(t)).toBeNull();
    await order(t, [[a.id, 2]]);
    expect(await usual(t)).toMatchObject({ restaurant: { id: a.restaurant_id }, items: [{ dish_id: a.id, quantity: 2 }], blocked: [], times: 2, total: a.price * 2 });
  });

  it('takes the most frequent place, its regular dishes and the most common quantity', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    const extra = pick((d) => d.restaurant_id === a.restaurant_id && d.id !== a.id);
    await order(t, [[b.id, 1]]); await order(t, [[b.id, 1]]);
    await order(t, [[a.id, 3]]); await order(t, [[a.id, 1], [extra.id, 1]]); await order(t, [[a.id, 3]]);
    const u = await usual(t);
    expect(u.restaurant.id).toBe(a.restaurant_id);
    expect(u.items).toEqual([expect.objectContaining({ dish_id: a.id, quantity: 3 })]); // the one-off extra is not a habit
  });

  it('is private to each user', async () => {
    const [x, y] = [await newUser(app.base, { diet: 'nonveg', city: 'Delhi' }), await newUser(app.base, { diet: 'nonveg', city: 'Delhi' })];
    await order(x, [[a.id, 1]]); await order(x, [[a.id, 1]]);
    expect(await usual(y)).toBeNull();
    expect((await api(app.base, 'GET', '/api/usual')).status).toBe(401);
  });
});

describe('ordering the usual in chat, without the model', () => {
  it('adds it, previews it, and still waits for a yes', async () => {
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    await order(t, [[a.id, 2]]); await order(t, [[a.id, 2]]);
    m.use(boom as never);
    const first = await chat(t, 'my usual please');
    expect(first.ev.map((e) => e.type).filter((x) => x !== 'text')).toEqual(['start', 'tool_start', 'tool_end', 'cart', 'tool_start', 'tool_end', 'preview', 'done']);
    expect(first.said).toContain(a.name);
    expect(await orders(t)).toHaveLength(2);
    await chat(t, 'yes', first.conv);
    expect((await orders(t))[0].items).toEqual([expect.objectContaining({ dish_id: a.id, quantity: 2 })]);
  });

  it("today's allergies win over yesterday's habit", async () => {
    const nutty = pick((d, r) => r.city === 'Delhi' && r.is_open && d.allergens.includes('peanut'));
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    await order(t, [[nutty.id, 1]]); await order(t, [[nutty.id, 1]]);
    const { profile } = (await api(app.base, 'GET', '/api/me', { token: t })).json;
    await api(app.base, 'PUT', '/api/profile', { token: t, body: { ...profile, allergens: ['peanut'] } });
    m.use(boom as never);
    const r = await chat(t, 'my usual');
    expect(r.said).toMatch(/contains peanut/);
    expect((await api(app.base, 'GET', '/api/cart', { token: t })).json.items).toEqual([]);
  });

  it('says so when there is no usual, in the right language, and never overwrites a cart', async () => {
    m.use(boom as never);
    const fresh = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    expect((await chat(fresh, 'mera usual mangwa do')).said).toMatch(/usual nahi pata/);
    const t = await newUser(app.base, { diet: 'nonveg', city: 'Delhi' });
    await order(t, [[a.id, 1]]); await order(t, [[a.id, 1]]);
    await api(app.base, 'POST', '/api/cart/items', { token: t, body: { dish_id: b.id } });
    expect((await chat(t, 'my usual')).said).toMatch(/Clear it first/);
    expect((await api(app.base, 'GET', '/api/cart', { token: t })).json.items[0].dish_id).toBe(b.id);
  });
});

describe('recognising the request', () => {
  it.each(['my usual', 'My usual please!', 'order my usual', 'mera usual mangwa do', 'the usual'])('yes: %s', (s) => expect(asksForUsual(s)).toBe(true));
  it.each(['my usual but make it two', 'my usual budget', 'is my usual place open', 'not my usual', 'usual', 'yes'])('no: %s', (s) => expect(asksForUsual(s)).toBe(false));
});
