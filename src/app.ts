import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express, { type Express } from 'express';
import type { LanguageModel } from 'ai';
import { registerAgentRoutes } from './agent/routes.js';
import { modelFromConfig } from './agent/model.js';
import { loadConfig, type Config } from './config.js';
import type { Ctx } from './ctx.js';
import { createDb, type Db } from './db/index.js';
import { applySchema, seed } from './db/seed.js';
import { createEvents } from './events.js';
import { errorHandler } from './http/middleware.js';
import { registerApi } from './http/routes.js';
import { mountMcp } from './mcp/mount.js';
import { Catalogue } from './services/catalogue.js';
import { Simulator } from './services/simulator.js';

export interface BuiltApp { app: Express; db: Db; ctx: Ctx; close(): Promise<void> }

/** Builds the whole service: schema, seed, simulator, API, MCP and the web app. Does not listen. */
export async function createApp(opts: { db?: Db; config?: Partial<Config>; /** Language model for Genie; tests pass the SDK's mock model. */ model?: LanguageModel } = {}): Promise<BuiltApp> {
  const config = loadConfig(process.env, opts.config);
  const ownsDb = !opts.db;
  const db = opts.db ?? createDb(config.databaseUrl);
  await applySchema(db);
  await seed(db, config.dataDir);
  const catalogue = await Catalogue.load(db);

  const model = opts.model ?? modelFromConfig(config);
  const ctx = { db, config, catalogue, model, events: createEvents(), now: config.now ?? Date.now } as Ctx;
  ctx.simulator = new Simulator(() => ctx);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  app.get('/healthz', (_req, res) => { res.json({ ok: true }); });
  const mcp = mountMcp(app, ctx);
  registerApi(app, ctx, (api) => registerAgentRoutes(api, ctx));

  const indexHtml = join(config.webDist, 'index.html');
  if (existsSync(indexHtml)) {
    app.use(express.static(config.webDist, { index: false, maxAge: '1h' }));
    // SPA fallback for page loads only; API, MCP and health routes never reach it.
    app.use((req, res, next) => {
      if ((req.method !== 'GET' && req.method !== 'HEAD') || /^\/(api|mcp|healthz)(\/|$)/.test(req.path)) return next();
      res.sendFile(indexHtml);
    });
  }
  app.use(errorHandler());

  // Orders that were active before a restart resume ticking.
  ctx.simulator.kick();

  return {
    app, db, ctx,
    async close() {
      await ctx.simulator.stop();
      await mcp.close();
      if (ownsDb) await db.close();
    },
  };
}
