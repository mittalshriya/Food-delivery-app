import express, { type Express, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Ctx } from '../ctx.js';
import { AppError, validation } from '../domain/errors.js';
import { ALLERGENS, DIETS, cityList } from '../domain/vocab.js';
import * as auth from '../services/auth.js';
import { addToCart, clearCart, viewCart } from '../services/cart.js';
import { placeOrder, previewOrder } from '../services/checkout.js';
import { cancelOrder, getOrder, listOrders } from '../services/orders.js';
import { getProfile, updateProfile } from '../services/profile.js';
import { getMenu, searchRestaurants, type SearchInput } from '../services/search.js';
import { getUsual } from '../services/usual.js';
import { clearSessionCookie, csrfGuard, requireUser, setSessionCookie } from './middleware.js';

const iso = (ms: number) => new Date(ms).toISOString();
const uid = (req: Request) => req.userId!;

const asNum = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : undefined);
const asList = (v: unknown): string[] | undefined => {
  if (v === undefined) return undefined;
  return (Array.isArray(v) ? v : [v]).flatMap((x) => String(x).split(',')).map((s) => s.trim()).filter(Boolean);
};

function searchFromQuery(q: Request['query']): SearchInput {
  const s = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : undefined);
  const input: SearchInput = {};
  const num = (k: string) => { const raw = s(k); const n = asNum(raw); if (raw !== undefined && Number.isNaN(n)) throw validation(`${k} must be a number.`, { field: k }); return n; };
  if (s('query') ?? s('q')) input.query = (s('query') ?? s('q'))!;
  if (s('cuisine')) input.cuisine = s('cuisine')!;
  if (s('veg_only')) input.veg_only = ['true', '1', 'yes'].includes(s('veg_only')!.toLowerCase());
  for (const k of ['max_price', 'min_rating', 'max_eta_minutes', 'min_spice', 'max_spice', 'limit'] as const) { const n = num(k); if (n !== undefined) input[k] = n; }
  const avoid = asList(q.avoid_allergens);
  if (avoid) input.avoid_allergens = avoid;
  if (s('sort')) input.sort = s('sort')!;
  return input;
}

/** `extra` lets the agent phase add authenticated routes (POST /api/chat, GET /api/conversations/latest) on the same router. */
export function registerApi(app: Express, ctx: Ctx, extra?: (api: express.Router) => void): void {
  const rl = ctx.config.rateLimit;
  const limiter = (max: number) => rl.enabled
    ? rateLimit({
        windowMs: rl.windowMs, limit: max, standardHeaders: 'draft-7', legacyHeaders: false,
        validate: { xForwardedForHeader: false, trustProxy: false },
        handler: (_req, res) => { res.status(429).json(new AppError('RATE_LIMITED', 'Too many requests. Wait a moment and try again.').toBody()); },
      })
    : (_req: Request, _res: Response, next: () => void) => next();

  const json = express.json({ limit: '100kb' });
  const api = express.Router();
  api.use(json);
  const user = requireUser(ctx);
  const guard = csrfGuard(ctx);

  // ---- public ----
  api.get('/meta', (_req, res) => {
    res.json({ cities: cityList(), cuisines: ctx.catalogue.cuisines, allergens: ALLERGENS, diets: DIETS });
  });

  api.post('/auth/signup', limiter(rl.authMax), async (req, res) => {
    const r = await auth.signup(ctx, req.body);
    setSessionCookie(ctx, res, r.session.token, r.session.expires_at);
    res.status(201).json({ user: r.user, profile: r.profile });
  });

  api.post('/auth/login', limiter(rl.authMax), async (req, res) => {
    const r = await auth.login(ctx, req.body);
    setSessionCookie(ctx, res, r.session.token, r.session.expires_at);
    res.json({ user: r.user, profile: r.profile });
  });

  api.post('/auth/logout', async (req, res) => {
    try {
      await user(req, res, () => undefined);
      if (req.sessionTokenId && req.userId) await auth.revokeToken(ctx, req.sessionTokenId, req.userId);
    } catch { /* logging out without a session is fine */ }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  api.post('/eval/token', limiter(rl.evalMax), async (req, res) => {
    const r = await auth.createEvalUser(ctx, req.body);
    res.status(200).json({ token: r.token, expires_at: iso(r.expires_at), profile: r.profile });
  });

  // ---- everything below needs a session or bearer token ----
  api.use(user, guard);

  api.get('/me', async (req, res) => {
    const u = await auth.getUser(ctx.db, uid(req));
    if (!u) throw new AppError('UNAUTHENTICATED', 'Sign in to continue.');
    res.json({ user: u, profile: await getProfile(ctx.db, uid(req)) });
  });

  api.put('/profile', async (req, res) => {
    const profile = await updateProfile(ctx, uid(req), req.body);
    const u = await auth.getUser(ctx.db, uid(req));
    res.json({ user: u, profile });
  });

  api.post('/tokens', async (req, res) => {
    const t = await auth.createPersonalToken(ctx, uid(req), (req.body as { name?: unknown } | undefined)?.name);
    res.status(201).json({ id: t.id, name: t.name, token: t.token, created_at: iso(t.created_at), expires_at: iso(t.expires_at) });
  });
  api.get('/tokens', async (req, res) => {
    const rows = await auth.listPersonalTokens(ctx, uid(req));
    res.json({
      tokens: rows.map((t) => ({
        id: t.id, name: t.name, created_at: iso(t.created_at), expires_at: iso(t.expires_at),
        ...(t.last_used_at !== null ? { last_used_at: iso(t.last_used_at) } : {}),
      })),
    });
  });
  api.delete('/tokens/:id', async (req, res) => {
    const ok = await auth.revokeToken(ctx, String(req.params.id), uid(req));
    if (!ok) throw new AppError('NOT_FOUND', 'Token not found.');
    res.json({ ok: true });
  });

  api.get('/restaurants', async (req, res) => { res.json(await searchRestaurants(ctx, uid(req), searchFromQuery(req.query))); });
  api.get('/restaurants/:id/menu', async (req, res) => { res.json(await getMenu(ctx, uid(req), req.params.id)); });

  api.get('/usual', async (req, res) => { res.json({ usual: await getUsual(ctx, uid(req)) }); });
  api.get('/cart', async (req, res) => { res.json(await viewCart(ctx, uid(req))); });
  api.post('/cart/items', async (req, res) => { res.json(await addToCart(ctx, uid(req), (req.body ?? {}) as never)); });
  api.delete('/cart', async (req, res) => { res.json(await clearCart(ctx, uid(req))); });

  api.post('/checkout/preview', async (req, res) => { res.json(await previewOrder(ctx, uid(req), (req.body ?? {}) as never)); });
  api.post('/checkout/place', async (req, res) => { res.json(await placeOrder(ctx, uid(req), (req.body as { confirmation_id?: unknown } | undefined)?.confirmation_id)); });

  api.get('/orders', async (req, res) => { res.json({ orders: await listOrders(ctx, uid(req)) }); });
  api.get('/orders/:id', async (req, res) => { res.json(await getOrder(ctx, uid(req), String(req.params.id))); });
  api.post('/orders/:id/cancel', async (req, res) => { res.json(await cancelOrder(ctx, uid(req), req.params.id)); });

  api.get('/orders/:id/stream', async (req, res) => {
    const userId = uid(req);
    const first = await getOrder(ctx, userId, String(req.params.id));
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const send = (o: unknown) => { res.write(`event: order\ndata: ${JSON.stringify(o)}\n\n`); };
    send(first);
    const off = ctx.events.on('order', (e) => { if (e.userId === userId && e.order.id === first.id) send(e.order); });
    const beat = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
    beat.unref();
    req.on('close', () => { clearInterval(beat); off(); });
  });

  extra?.(api);
  app.use('/api', api);
  app.use('/api', (_req, res) => { res.status(404).json(new AppError('NOT_FOUND', 'No such API route.').toBody()); });
}
