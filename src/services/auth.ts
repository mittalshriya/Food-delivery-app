import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Ctx } from '../ctx.js';
import type { Queryable } from '../db/index.js';
import { AppError, validation } from '../domain/errors.js';
import { createProfile, getProfile, parseProfileInput, type Profile } from './profile.js';

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export type TokenKind = 'session' | 'personal' | 'eval' | 'agent';
export interface User { id: string; email: string | null; name: string }

export const newId = (prefix: string, bytes = 9) => `${prefix}_${randomBytes(bytes).toString('base64url')}`;
export const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');

async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const dk = await scryptAsync(pw, salt, 64);
  return `scrypt$${salt.toString('base64')}$${dk.toString('base64')}`;
}

async function checkPassword(pw: string, stored: string | null): Promise<boolean> {
  const parts = (stored ?? '').split('$');
  const salt = Buffer.from(parts[1] ?? 'AAAAAAAAAAAAAAAAAAAAAA==', 'base64');
  const expected = Buffer.from(parts[2] ?? '', 'base64');
  const dk = await scryptAsync(pw, salt, 64); // always computed, so unknown emails cost the same
  return parts[0] === 'scrypt' && expected.length === dk.length && timingSafeEqual(dk, expected);
}

export async function issueToken(q: Queryable, ctx: Pick<Ctx, 'now'>, userId: string, kind: TokenKind, ttlMs: number, name = '') {
  const raw = `twg_${randomBytes(32).toString('base64url')}`;
  const id = newId('tok');
  const now = ctx.now();
  await q.query(
    'INSERT INTO tokens (id,user_id,token_hash,kind,name,created_at,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [id, userId, hashToken(raw), kind, name, now, now + ttlMs],
  );
  return { id, token: raw, created_at: now, expires_at: now + ttlMs };
}

export interface VerifiedToken { userId: string; tokenId: string; kind: TokenKind; expiresAt: number }

/** Returns null for unknown, revoked or expired tokens. The raw token is never stored or logged. */
export async function verifyToken(ctx: Ctx, raw: string, kinds?: TokenKind[]): Promise<VerifiedToken | null> {
  if (!raw || raw.length > 200) return null;
  const r = await ctx.db.query<{ id: string; user_id: string; kind: TokenKind; expires_at: number; revoked: boolean; last_used_at: number | null }>(
    'SELECT id,user_id,kind,expires_at,revoked,last_used_at FROM tokens WHERE token_hash=$1', [hashToken(raw)],
  );
  const t = r.rows[0];
  const now = ctx.now();
  if (!t || t.revoked || t.expires_at <= now || (kinds && !kinds.includes(t.kind))) return null;
  if (t.last_used_at === null || now - t.last_used_at > 300_000) {
    void ctx.db.query('UPDATE tokens SET last_used_at=$1 WHERE id=$2', [now, t.id]).catch(() => undefined);
  }
  return { userId: t.user_id, tokenId: t.id, kind: t.kind, expiresAt: t.expires_at };
}

export async function signup(ctx: Ctx, body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  const password = typeof b.password === 'string' ? b.password : '';
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(email)) throw validation('Enter a valid email address.', { field: 'email' });
  if (password.length < 8 || password.length > 200) throw validation('Password must be 8 to 200 characters.', { field: 'password' });
  if (!name || name.length > 80) throw validation('Enter your name (up to 80 characters).', { field: 'name' });
  const input = parseProfileInput(b.profile ?? {}, { requireDiet: true, requireCity: true });
  const hash = await hashPassword(password);
  const id = newId('usr');
  try {
    return await ctx.db.tx(async (q) => {
      await q.query('INSERT INTO users (id,email,name,password_hash,kind,created_at) VALUES ($1,$2,$3,$4,$5,$6)', [id, email, name, hash, 'web', ctx.now()]);
      const profile = await createProfile(q, ctx, id, input);
      const session = await issueToken(q, ctx, id, 'session', ctx.config.sessionTtlMs);
      return { user: { id, email, name } as User, profile, session };
    });
  } catch (e: any) {
    if (e?.code === '23505' || /unique|duplicate/i.test(String(e?.message))) throw new AppError('EMAIL_TAKEN', 'An account with this email already exists. Log in instead.');
    throw e;
  }
}

export async function login(ctx: Ctx, body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  const password = typeof b.password === 'string' ? b.password : '';
  const r = await ctx.db.query<{ id: string; email: string; name: string; password_hash: string | null }>(
    'SELECT id,email,name,password_hash FROM users WHERE email=$1', [email],
  );
  const u = r.rows[0];
  const ok = await checkPassword(password.slice(0, 200), u?.password_hash ?? null);
  if (!u || !ok) throw new AppError('INVALID_CREDENTIALS', 'Email or password is incorrect.');
  const session = await issueToken(ctx.db, ctx, u.id, 'session', ctx.config.sessionTtlMs);
  const profile = await getProfile(ctx.db, u.id);
  return { user: { id: u.id, email: u.email, name: u.name } as User, profile, session };
}

export async function revokeToken(ctx: Ctx, tokenId: string, userId?: string) {
  const r = await ctx.db.query(
    userId ? 'UPDATE tokens SET revoked=true WHERE id=$1 AND user_id=$2 RETURNING id' : 'UPDATE tokens SET revoked=true WHERE id=$1 RETURNING id',
    userId ? [tokenId, userId] : [tokenId],
  );
  return r.rows.length > 0;
}

export async function getUser(q: Queryable, userId: string): Promise<User | null> {
  const r = await q.query<User>('SELECT id,email,name FROM users WHERE id=$1', [userId]);
  return r.rows[0] ?? null;
}

/** POST /api/eval/token: a fresh isolated user with the given profile. */
export async function createEvalUser(ctx: Ctx, body: unknown): Promise<{ token: string; expires_at: number; user_id: string; profile: Profile }> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw validation('Send a JSON object with diet and city.');
  const input = parseProfileInput(body, { requireDiet: true, requireCity: true });
  const id = newId('usr');
  return ctx.db.tx(async (q) => {
    await q.query('INSERT INTO users (id,email,name,password_hash,kind,created_at) VALUES ($1,NULL,$2,NULL,$3,$4)', [id, 'Eval user', 'eval', ctx.now()]);
    const profile = await createProfile(q, ctx, id, input);
    const t = await issueToken(q, ctx, id, 'eval', ctx.config.evalTokenTtlMs, 'eval');
    return { token: t.token, expires_at: t.expires_at, user_id: id, profile };
  });
}

export async function listPersonalTokens(ctx: Ctx, userId: string) {
  const r = await ctx.db.query<{ id: string; name: string; created_at: number; expires_at: number; last_used_at: number | null }>(
    `SELECT id,name,created_at,expires_at,last_used_at FROM tokens WHERE user_id=$1 AND kind='personal' AND revoked=false AND expires_at>$2 ORDER BY created_at DESC`,
    [userId, ctx.now()],
  );
  return r.rows;
}

export async function createPersonalToken(ctx: Ctx, userId: string, name: unknown) {
  const n = typeof name === 'string' ? name.trim() : '';
  if (!n || n.length > 60) throw validation('Give the token a name of up to 60 characters.', { field: 'name' });
  const count = await ctx.db.query<{ c: number }>(`SELECT count(*)::int AS c FROM tokens WHERE user_id=$1 AND kind='personal' AND revoked=false AND expires_at>$2`, [userId, ctx.now()]);
  if ((count.rows[0]?.c ?? 0) >= 20) throw validation('You already have 20 active tokens. Revoke one first.');
  const t = await issueToken(ctx.db, ctx, userId, 'personal', ctx.config.personalTokenTtlMs, n);
  return { id: t.id, name: n, token: t.token, created_at: t.created_at, expires_at: t.expires_at };
}

/** Short-lived token for the Genie agent to call /mcp on behalf of a user. */
export const issueAgentToken = (ctx: Ctx, userId: string, ttlMs = 10 * 60_000) => issueToken(ctx.db, ctx, userId, 'agent', ttlMs, 'genie');
