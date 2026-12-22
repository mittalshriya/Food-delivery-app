import { existsSync } from 'node:fs';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { ensureDemoUsers } from './services/demo.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig();
if (config.production && !config.databaseUrl) {
  // The built-in database needs more memory than a small server has, and its data would be lost on restart.
  console.error('DATABASE_URL is not set. Add a Postgres connection string (for example from Neon) and start again.');
  process.exit(1);
}
const { app, ctx, close } = await createApp({ config: { databaseUrl: config.databaseUrl ?? 'file:.data/pglite' } });
await ensureDemoUsers(ctx);
const server = app.listen(config.port, () => {
  console.log(`Twiggy Genie listening on http://localhost:${config.port}`);
});

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  server.close();
  await close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
