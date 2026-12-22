import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Ctx } from '../ctx.js';
import { AppError } from '../domain/errors.js';
import { verifyToken } from '../services/auth.js';

declare module 'express-serve-static-core' {
  interface Request {
    userId?: string;
    viaCookie?: boolean;
    sessionTokenId?: string;
  }
}

export const COOKIE = 'twiggy_session';

export function readCookie(req: Request, name: string): string | undefined {
  const h = req.headers.cookie;
  if (!h) return undefined;
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

export function bearer(req: Request): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
  return m?.[1];
}

export function setSessionCookie(ctx: Ctx, res: Response, token: string, expiresAt: number) {
  const secure = ctx.config.publicUrl?.startsWith('https:') || ctx.config.production;
  const maxAge = Math.max(0, Math.floor((expiresAt - ctx.now()) / 1000));
  res.append('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}

export function clearSessionCookie(res: Response) {
  res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const hostnameOf = (v: string) => { try { return new URL(v.includes('://') ? v : `http://${v}`).hostname.toLowerCase(); } catch { return ''; } };

/** Origins and hosts this deployment answers to. Clients that send no Origin (CLI, server-side connectors) are always fine. */
export function originPolicy(ctx: Ctx) {
  const hosts = new Set<string>([...LOCAL, ...ctx.config.allowedHosts.map(hostnameOf)]);
  if (ctx.config.publicUrl) hosts.add(hostnameOf(ctx.config.publicUrl));
  for (const o of ctx.config.allowedOrigins) hosts.add(hostnameOf(o));
  return {
    originAllowed(origin: string | undefined, hostHeader: string | undefined): boolean {
      if (!origin) return true;
      if (origin === 'null') return false;
      const h = hostnameOf(origin);
      if (!h) return false;
      if (hosts.has(h)) return true;
      // Same host the request was addressed to (covers an unconfigured deployment).
      return !ctx.config.publicUrl && !!hostHeader && h === hostnameOf(hostHeader);
    },
    hostAllowed(hostHeader: string | undefined): boolean {
      if (!ctx.config.publicUrl && !ctx.config.allowedHosts.length) return true; // nothing configured to compare with
      const h = hostnameOf(hostHeader ?? '');
      return !!h && hosts.has(h);
    },
  };
}

/** Resolves a cookie or bearer token to req.userId. 401 when absent or expired. */
export function requireUser(ctx: Ctx): RequestHandler {
  return async (req, _res, next) => {
    try {
      const b = bearer(req);
      const c = b ? undefined : readCookie(req, COOKIE);
      const raw = b ?? c;
      const v = raw ? await verifyToken(ctx, raw) : null;
      if (!v) throw new AppError('UNAUTHENTICATED', 'Sign in to continue.');
      req.userId = v.userId;
      req.viaCookie = !b;
      req.sessionTokenId = v.tokenId;
      next();
    } catch (e) { next(e); }
  };
}

/** Cookie-authenticated writes must come from our own origin (CSRF defence on top of SameSite). Bearer calls are exempt. */
export function csrfGuard(ctx: Ctx): RequestHandler {
  const policy = originPolicy(ctx);
  return (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.viaCookie) return next();
    if (!policy.originAllowed(req.headers.origin, req.headers.host)) return next(new AppError('FORBIDDEN_ORIGIN', 'Request origin not allowed.'));
    next();
  };
}

export function errorHandler(): (err: unknown, req: Request, res: Response, next: NextFunction) => void {
  return (err, _req, res, _next) => {
    if (res.headersSent) { res.end(); return; }
    if (err instanceof AppError) { res.status(err.status).json(err.toBody()); return; }
    const status = (err as { status?: number })?.status;
    if (status === 400 || (err as { type?: string })?.type === 'entity.parse.failed') {
      res.status(400).json(new AppError('VALIDATION', 'Request body is not valid JSON.').toBody());
      return;
    }
    if (status === 413) { res.status(413).json(new AppError('VALIDATION', 'Request body is too large.').toBody()); return; }
    console.error('unhandled error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json(new AppError('INTERNAL', 'Something went wrong on the server. Try again.').toBody());
  };
}
