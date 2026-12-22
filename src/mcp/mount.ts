import type { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import { requireBearerAuth } from '@modelcontextprotocol/express';
import { createMcpHandler, OAuthError, OAuthErrorCode, type AuthInfo } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import type { Ctx } from '../ctx.js';
import { originPolicy } from '../http/middleware.js';
import { verifyToken } from '../services/auth.js';
import { buildMcpServer } from './server.js';

/**
 * Mounts /mcp. Bearer token only (never a query string). Serves 2026-07-28 clients and older
 * `initialize` clients on the same URL; both are stateless, so carts and orders live in the database.
 */
export function mountMcp(app: Express, ctx: Ctx): { close(): Promise<void> } {
  const handler = createMcpHandler(
    ({ authInfo }) => buildMcpServer(ctx, String(authInfo?.extra?.userId)),
    { onerror: (e) => console.error('mcp error:', e.message), maxRequestBodySize: 1_000_000 },
  );

  const policy = originPolicy(ctx);
  const originGuard: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    if (!policy.hostAllowed(req.headers.host)) { res.status(403).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Host not allowed.' }, id: null }); return; }
    if (!policy.originAllowed(req.headers.origin, req.headers.host)) { res.status(403).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Origin not allowed.' }, id: null }); return; }
    next();
  };

  const auth = requireBearerAuth({
    verifier: {
      async verifyAccessToken(token: string): Promise<AuthInfo> {
        const v = await verifyToken(ctx, token, ['personal', 'eval', 'agent']);
        if (!v) throw new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid or expired token.');
        return { token, clientId: v.userId, scopes: [], expiresAt: Math.floor(v.expiresAt / 1000), extra: { userId: v.userId } };
      },
    },
  });

  const node = toNodeHandler(handler);
  app.all('/mcp', originGuard, auth, (req, res, next) => { node(req, res).catch(next); });
  return { close: () => handler.close() };
}
