import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { TestProject } from 'vitest/node';
import { loadConfig } from '../src/config.js';
import { applySchema, seed } from '../src/db/seed.js';
import type { Db } from '../src/db/index.js';

declare module 'vitest' { interface ProvidedContext { dbSnapshot: string } }

/** Seeds one database per test run and shares its dump, so each file starts in milliseconds instead of seconds. */
export default async function setup(project: TestProject) {
  const lite = new PGlite();
  const db = { query: (s: string, p?: unknown[]) => lite.query(s, p as any[]), exec: async (s: string) => { await lite.exec(s); } } as unknown as Db;
  await applySchema(db);
  await seed(db, loadConfig({}).dataDir);
  const dir = mkdtempSync(join(tmpdir(), 'twiggy-test-'));
  const file = join(dir, 'db.tar');
  writeFileSync(file, Buffer.from(await (await lite.dumpDataDir('none')).arrayBuffer()));
  await lite.close();
  project.provide('dbSnapshot', file);
  return () => rmSync(dir, { recursive: true, force: true });
}
