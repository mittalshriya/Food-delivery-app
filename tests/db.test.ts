import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb, strictSsl } from '../src/db/index.js';
import { applySchema, seed } from '../src/db/seed.js';
import { loadConfig } from '../src/config.js';

const dataDir = loadConfig().dataDir;

describe('database adapter', () => {
  it('seeds the dataset once and skips on repeat', async () => {
    const db = createDb('memory://');
    await applySchema(db);
    await applySchema(db);
    expect((await seed(db, dataDir)).seeded).toBe(true);
    const t0 = Date.now();
    expect((await seed(db, dataDir)).seeded).toBe(false);
    expect(Date.now() - t0).toBeLessThan(500);
    const c = await db.query<{ r: number; d: number; z: number; closed: number }>(
      `SELECT (SELECT count(*) FROM restaurants)::int r, (SELECT count(*) FROM dishes)::int d,
              (SELECT count(*) FROM dishes WHERE spice_level=0)::int z, (SELECT count(*) FROM restaurants WHERE NOT is_open)::int closed`,
    );
    expect(c.rows[0]!.r).toBe(120);
    expect(c.rows[0]!.d).toBe(3000);
    expect(c.rows[0]!.z).toBeGreaterThan(0);
    expect(c.rows[0]!.closed).toBe(9);
    const dish = await db.query<{ allergens: string[]; price: number }>(`SELECT allergens, price FROM dishes WHERE id='D0003'`);
    expect(dish.rows[0]).toEqual({ allergens: ['gluten', 'tree_nut'], price: 343 });
    await db.close();
  }, 90_000); // a truly cold database start, which is slow on a busy machine

  it('repairs a partial seed', async () => {
    const db = createDb();
    await applySchema(db);
    await seed(db, dataDir);
    await db.query(`DELETE FROM dishes WHERE id='D0001'`);
    expect((await seed(db, dataDir)).seeded).toBe(true);
    expect((await db.query(`SELECT 1 FROM dishes WHERE id='D0001'`)).rows).toHaveLength(1);
    await db.close();
  });

  it('transactions roll back on error', async () => {
    const db = createDb();
    await db.exec('CREATE TABLE t (id int PRIMARY KEY)');
    await expect(db.tx(async (q) => { await q.query('INSERT INTO t VALUES (1)'); throw new Error('boom'); })).rejects.toThrow('boom');
    expect((await db.query('SELECT * FROM t')).rows).toHaveLength(0);
    await db.close();
  });

  it('concurrent transactions serialise instead of interleaving', async () => {
    const db = createDb();
    await db.exec('CREATE TABLE c (n int)');
    await db.query('INSERT INTO c VALUES (0)');
    await Promise.all(Array.from({ length: 20 }, () => db.tx(async (q) => {
      const { rows } = await q.query<{ n: number }>('SELECT n FROM c FOR UPDATE');
      await new Promise((r) => setTimeout(r, 1));
      await q.query('UPDATE c SET n=$1', [rows[0]!.n + 1]);
    })));
    expect((await db.query<{ n: number }>('SELECT n FROM c')).rows[0]!.n).toBe(20);
    await db.close();
  });

  it('file: urls persist between connections', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'pg-')), 'data');
    const a = createDb(`file:${dir}`);
    await a.exec('CREATE TABLE p (v text)');
    await a.query(`INSERT INTO p VALUES ('kept')`);
    await a.close();
    const b = createDb(`file:${dir}`);
    expect((await b.query<{ v: string }>('SELECT v FROM p')).rows[0]!.v).toBe('kept');
    await b.close();
  });

  it('rejects unknown schemes', () => {
    expect(() => createDb('mysql://x')).toThrow(/Unsupported/);
  });
});

describe('strictSsl', () => {
  it('names the strict mode and leaves the rest of the address alone', () => {
    expect(strictSsl('postgresql://u:p@h/db?sslmode=require&channel_binding=require')).toBe('postgresql://u:p@h/db?sslmode=verify-full&channel_binding=require');
    expect(strictSsl('postgres://u:p@h/db')).toBe('postgres://u:p@h/db');
    expect(strictSsl('postgres://u:p@h/db?sslmode=disable')).toBe('postgres://u:p@h/db?sslmode=disable');
  });
});
