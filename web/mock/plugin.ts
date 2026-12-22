/**
 * A stand-in for the backend, for working on screens without it. Dev server only: vite.config.ts
 * loads this file when VITE_MOCK=1 or `npm run dev:mock`, and never during a build.
 *
 * It follows ARCHITECTURE.md, but the "agent" is a handful of pattern matches:
 *   any food words         search, add, preview       "make it two" / "do kar do"   quantity
 *   "party" or "ten"       an order above 2,000       "yes" / "haan"                place it
 *   "check"                preview again              "dessert"                     no match
 *   "mock error|cut|slow|expire|logout|limit"         failure cases
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import type {
  Cart, ChatEvent, Conversation, Me, Order, OrderStatus, Preview, Profile, TokenInfo, ToolRecord, VegType,
} from '../src/lib/types.ts';

interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: VegType; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
}
interface Restaurant { id: string; name: string; city: string; cuisine: string; is_open: boolean; rating: number }

const load = <T>(file: string) =>
  JSON.parse(readFileSync(new URL(`../../data/${file}`, import.meta.url), 'utf8')) as T;

const CITIES = [
  { name: 'Bengaluru', lat: 12.9716, lng: 77.5946 }, { name: 'Mumbai', lat: 19.076, lng: 72.8777 },
  { name: 'Delhi', lat: 28.6139, lng: 77.209 }, { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  { name: 'Chennai', lat: 13.0827, lng: 80.2707 }, { name: 'Pune', lat: 18.5204, lng: 73.8567 },
];
const STEPS: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const STEP_MS = 7000;

interface Account {
  me: Me; password: string; lines: Map<string, number>; orders: Order[]; tokens: TokenInfo[];
  chat: Conversation; watchers: Set<(order: Order) => void>;
}

class Fail extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
const now = () => new Date().toISOString();
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function mockApi(): Plugin {
  const restaurants = new Map(load<Restaurant[]>('restaurants.json').map((r) => [r.id, r]));
  const dishes = new Map(load<Dish[]>('dishes.json').map((d) => [d.id, d]));
  const accounts = new Map<string, Account>();
  const sessions = new Map<string, Account>();

  const cartOf = (a: Account): Cart => {
    const items = [...a.lines].flatMap(([id, quantity]) => {
      const d = dishes.get(id);
      return d ? [{ d, quantity }] : [];
    });
    const place = restaurants.get(items[0]?.d.restaurant_id ?? '');
    const total = items.reduce((sum, { d, quantity }) => sum + d.price * quantity, 0);
    const { budget } = a.me.profile;
    return {
      restaurant: place ? { id: place.id, name: place.name, cuisine: place.cuisine, is_open: place.is_open } : null,
      items: items.map(({ d, quantity }) => ({
        dish_id: d.id, name: d.name, veg_type: d.veg_type, spice_level: d.spice_level, allergens: d.allergens,
        unit_price: d.price, quantity, line_total: d.price * quantity,
      })),
      total,
      item_count: items.reduce((n, i) => n + i.quantity, 0),
      eta_minutes: items.length ? Math.max(...items.map((i) => i.d.prep_minutes)) + 11 : null,
      avoid_allergens: [],
      warnings: total > budget ? [{ code: 'OVER_BUDGET', message: `This is ₹${total - budget} over your usual ₹${budget}.` }] : [],
    };
  };

  const previewOf = (a: Account, step: 1 | 2, ttl = 600_000): Preview => {
    const cart = cartOf(a);
    if (!cart.restaurant || cart.eta_minutes === null) throw new Fail(400, 'EMPTY_CART', 'Your ticket is empty.');
    const preview: Preview = {
      step, expires_at: new Date(Date.now() + ttl).toISOString(),
      restaurant: { id: cart.restaurant.id, name: cart.restaurant.name }, items: cart.items, total: cart.total,
      address: `${a.me.profile.address}, ${a.me.profile.city}`, eta_minutes: cart.eta_minutes, warnings: cart.warnings,
    };
    a.chat.preview = preview;
    return preview;
  };

  const advance = (a: Account, order: Order) => setTimeout(() => {
    const next = STEPS[STEPS.indexOf(order.status) + 1];
    if (order.status === 'CANCELLED' || !next) return;
    order.status = next;
    order.cancellable = next === 'ACCEPTED';
    order.history.push({ status: next, at: now() });
    a.watchers.forEach((w) => w(order));
    advance(a, order);
  }, STEP_MS);

  const place = (a: Account, p: Preview): Order => {
    const at = now();
    const order: Order = {
      id: `ORD-${randomUUID().slice(0, 8).toUpperCase()}`, status: 'PLACED', restaurant: p.restaurant,
      items: p.items.map(({ dish_id, name, unit_price, quantity, line_total }) => ({ dish_id, name, unit_price, quantity, line_total })),
      total: p.total, address: p.address, eta_minutes: p.eta_minutes, placed_at: at, cancellable: true,
      history: [{ status: 'PLACED', at }],
    };
    a.orders.unshift(order);
    a.lines.clear();
    a.chat.preview = null;
    advance(a, order);
    return order;
  };

  const allowed = (p: Profile) => (d: Dish) =>
    !d.allergens.some((x) => p.allergens.includes(x)) &&
    (p.diet === 'nonveg' || (p.diet === 'eggetarian' ? d.veg_type !== 'nonveg' : d.veg_type === 'veg' && (p.diet === 'veg' || d.jain_friendly)));

  async function chat(a: Account, message: string, res: ServerResponse) {
    const text = message.toLowerCase();
    if (text.includes('mock limit')) throw new Fail(429, 'RATE_LIMITED', 'You have sent a lot of messages. Wait a minute and try again.');
    if (text.includes('mock logout')) throw new Fail(401, 'UNAUTHORIZED', 'Sign in to continue.');

    let closed = false;
    res.on('close', () => { closed = true; });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const started = Date.now();
    const tools: ToolRecord[] = [];
    let said = '';

    // Splits every event across writes, and across UTF-8 characters, the way a network can.
    const emit = async (event: ChatEvent) => {
      const bytes = Buffer.from(`data: ${JSON.stringify(event)}\n\n`);
      const half = Math.floor(bytes.length / 2);
      if (closed) return;
      res.write(bytes.subarray(0, half));
      await wait(4);
      if (!closed) res.write(bytes.subarray(half));
    };
    const say = async (words: string) => {
      said += words;
      for (const delta of words.match(/\S+\s*|\s+/g) ?? []) {
        if (closed) return;
        await emit({ type: 'text', delta });
        await wait(text.includes('mock slow') ? 250 : 22);
      }
    };
    const tool = async (name: string, args: unknown, summary: string, ok = true) => {
      const id = randomUUID();
      const duration_ms = 250 + Math.round(Math.random() * 500);
      await emit({ type: 'tool_start', id, name, args });
      await wait(duration_ms);
      tools.push({ id, name, args, ok, summary, duration_ms });
      await emit({ type: 'tool_end', id, name, ok, summary, duration_ms });
    };

    a.chat.conversation_id ??= randomUUID();
    a.chat.messages.push({ role: 'user', content: message });
    await emit({ type: 'start', conversation_id: a.chat.conversation_id });
    const { profile } = a.me;
    const pending = a.chat.preview;
    const summary = () => cartOf(a).items.map((i) => `${i.quantity} ${i.name}`).join(' and ');
    const check = async (ttl?: number) => {
      await tool('preview_order', {}, `Checked the order, ₹${cartOf(a).total} in total`);
      await emit({ type: 'preview', preview: previewOf(a, 1, ttl) });
    };

    if (text.includes('mock error')) {
      await say('Let me look. ');
      await emit({ type: 'error', code: 'LLM_UNAVAILABLE', message: 'Genie could not think that through. Nothing was ordered. Try again.' });
      res.end();
      return;
    }
    if (text.includes('mock cut')) {
      await say('I found two places that');
      res.end();
      return;
    }
    if (/^(yes|haan|ha\b|ok)/.test(text) && pending) {
      const second = pending.total > 2000 && pending.step === 1;
      await tool('place_order', {}, second ? 'The order needs a second yes' : 'Placed the order');
      if (second) {
        await say(`This one is large, so please confirm once more. The total is **₹${pending.total}**.`);
        await emit({ type: 'preview', preview: previewOf(a, 2) });
      } else {
        const order = place(a, pending);
        await emit({ type: 'order', order });
        await emit({ type: 'cart', cart: cartOf(a) });
        await say(`Done. **${order.restaurant.name}** has your order and it should arrive in about ${order.eta_minutes} minutes.`);
      }
    } else if (/make it|do kar|two|double/.test(text) && a.lines.size > 0) {
      const id = [...a.lines.keys()].at(-1) ?? '';
      a.lines.set(id, 2);
      a.chat.preview = null;
      await tool('add_to_cart', { dish_id: id, quantity: 2, mode: 'set' }, `Set ${dishes.get(id)?.name ?? 'the dish'} to 2`);
      await emit({ type: 'cart', cart: cartOf(a) });
      await check();
      await say('Made it two. Shall I place it?');
    } else if (/check|expire/.test(text) && a.lines.size > 0) {
      await check(text.includes('expire') ? 4000 : undefined);
      await say(`That is ${summary()}. Shall I place it?`);
    } else if (/dessert|meetha|mock none/.test(text)) {
      await tool('search_restaurants', { cuisine: 'Desserts', max_price: 150 }, `Searched ${profile.city}, no safe dishes`, false);
      await say(`I could not find a dessert under ₹150 in ${profile.city}.\n\nI can try:\n- a higher limit, up to ₹300\n- a sweet dish from a **South Indian** place\n\nWhich would you like?`);
    } else {
      const spicy = /spic|teekh/.test(text);
      const party = /party|\bten\b|\b10\b/.test(text);
      const args = { ...(spicy ? { min_spice: 3 } : { max_spice: 3 }), ...(party ? {} : { max_price: 300 }), sort: 'rating', limit: 5 };
      const options = [...dishes.values()]
        .filter((d) => restaurants.get(d.restaurant_id)?.city === profile.city && restaurants.get(d.restaurant_id)?.is_open)
        .filter(allowed(profile))
        .filter((d) => (spicy ? d.spice_level >= 3 : d.spice_level <= 3) && (party || d.price <= 300))
        .sort((x, y) => y.rating - x.rating || x.price - y.price);
      const pick = options[0];
      await tool('search_restaurants', args, `Searched ${profile.city}, ${options.length} safe dishes`);
      if (!pick) {
        await say('Nothing matches that safely. Try a higher price or a different dish.');
      } else {
        const restaurant = restaurants.get(pick.restaurant_id);
        await tool('get_menu', { restaurant_id: pick.restaurant_id }, `Read the menu at ${restaurant?.name ?? 'the restaurant'}`);
        await say(`**${pick.name}** from **${restaurant?.name ?? ''}** fits best. It is rated ${pick.rating}, spice ${pick.spice_level} of 5, for ₹${pick.price}.\n\n`);
        const quantity = party ? Math.ceil(2100 / pick.price) : 1;
        a.lines.clear();
        a.lines.set(pick.id, quantity);
        a.chat.preview = null;
        await tool('add_to_cart', { dish_id: pick.id, quantity }, `Added ${quantity} ${pick.name}`);
        await emit({ type: 'cart', cart: cartOf(a) });
        await check();
        await say('Shall I place it, or change something?');
      }
    }
    a.chat.messages.push({ role: 'assistant', content: said, tools });
    await emit({
      type: 'done',
      usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0, tool_calls: tools.length, latency_ms: Date.now() - started },
    });
    res.end();
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
    const path = (req.url ?? '').split('?')[0] ?? '';
    const route = `${req.method ?? 'GET'} ${path}`;
    let raw = '';
    for await (const chunk of req) raw += String(chunk);
    const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    const sid = /genie_mock=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
    const begin = (a: Account) => {
      const id = randomUUID();
      sessions.set(id, a);
      res.setHeader('Set-Cookie', `genie_mock=${id}; HttpOnly; Path=/; SameSite=Lax`);
      return a.me;
    };
    await wait(150);

    if (route === 'GET /api/meta') {
      return {
        cities: CITIES, cuisines: [...new Set([...restaurants.values()].map((r) => r.cuisine))],
        allergens: ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'],
        diets: ['veg', 'jain', 'eggetarian', 'nonveg'],
      };
    }
    if (route === 'POST /api/auth/signup') {
      const email = String(body.email);
      if (accounts.has(email)) throw new Fail(409, 'EMAIL_TAKEN', 'An account with this email already exists. Sign in instead.');
      const account: Account = {
        me: { user: { id: randomUUID(), name: String(body.name), email }, profile: body.profile as Profile },
        password: String(body.password), lines: new Map(), orders: [], tokens: [], watchers: new Set(),
        chat: { conversation_id: null, messages: [], preview: null },
      };
      accounts.set(email, account);
      return begin(account);
    }
    if (route === 'POST /api/auth/login') {
      const account = accounts.get(String(body.email));
      if (account?.password !== body.password || !account) throw new Fail(401, 'BAD_LOGIN', 'That email and password do not match.');
      return begin(account);
    }
    if (route === 'POST /api/auth/logout') {
      sessions.delete(sid);
      return { ok: true };
    }

    const a = sessions.get(sid);
    if (!a) throw new Fail(401, 'UNAUTHORIZED', 'Sign in to continue.');
    const id = path.split('/')[3];

    switch (route) {
      case 'GET /api/me': return a.me;
      case 'PUT /api/profile':
        a.me = { ...a.me, profile: body as unknown as Profile };
        a.chat.preview = null;
        return a.me;
      case 'GET /api/cart': return cartOf(a);
      case 'DELETE /api/cart':
        a.lines.clear();
        a.chat.preview = null;
        return cartOf(a);
      case 'POST /api/cart/items': {
        const quantity = Number(body.quantity);
        if (quantity > 20) throw new Fail(400, 'VALIDATION', 'You can order up to 20 of one dish.');
        if (quantity === 0) a.lines.delete(String(body.dish_id));
        else a.lines.set(String(body.dish_id), quantity);
        a.chat.preview = null;
        return cartOf(a);
      }
      case 'GET /api/orders': return { orders: a.orders };
      case 'GET /api/usual': return { usual: null };
      case 'GET /api/tokens': return { tokens: a.tokens };
      case 'POST /api/tokens': {
        const token: TokenInfo = {
          id: randomUUID(), name: String(body.name), created_at: now(),
          expires_at: new Date(Date.now() + 90 * 864e5).toISOString(), last_used_at: null,
        };
        a.tokens.unshift(token);
        return { ...token, token: `mock_${randomUUID().replaceAll('-', '')}` };
      }
      case 'GET /api/conversations/latest': return a.chat;
      case 'POST /api/chat':
        if (!body.conversation_id) a.chat = { conversation_id: null, messages: [], preview: null };
        return chat(a, String(body.message), res);
    }
    if (route.startsWith('DELETE /api/tokens/')) {
      a.tokens = a.tokens.filter((t) => t.id !== id);
      return { ok: true };
    }
    const order = path.startsWith('/api/orders/') ? a.orders.find((o) => o.id === id) : undefined;
    if (!order) throw new Fail(404, 'NOT_FOUND', 'That order does not exist.');
    if (path.endsWith('/stream')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      const push = (o: Order) => { if (o.id === id) res.write(`event: order\ndata: ${JSON.stringify(o)}\n\n`); };
      push(order);
      a.watchers.add(push);
      res.on('close', () => a.watchers.delete(push));
      return undefined;
    }
    if (route.endsWith('/cancel')) {
      if (!order.cancellable) throw new Fail(409, 'NOT_CANCELLABLE', 'The kitchen has started, so this order can no longer be cancelled.');
      order.status = 'CANCELLED';
      order.cancellable = false;
      order.history.push({ status: 'CANCELLED', at: now() });
      a.watchers.forEach((w) => w(order));
    }
    return order;
  }

  return {
    name: 'genie-mock-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api/')) {
          next();
          return;
        }
        const reply = (status: number, data: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(data));
        };
        handle(req, res).then(
          (data) => { if (data !== undefined && !res.headersSent) reply(200, data); },
          (error: unknown) => {
            if (res.headersSent) res.end();
            else if (error instanceof Fail) reply(error.status, { error: { code: error.code, message: error.message } });
            else {
              server.config.logger.error(String(error));
              reply(500, { error: { code: 'INTERNAL', message: 'The mock API failed.' } });
            }
          },
        );
      });
    },
  };
}
