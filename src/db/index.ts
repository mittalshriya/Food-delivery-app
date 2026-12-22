import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export interface Db extends Queryable {
  /** Runs fn in one transaction. Rolls back if fn throws. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  /** Runs several statements (no parameters). */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  readonly kind: 'pglite' | 'postgres';
}

let memorySnapshot: Blob | undefined;
/** Tests only: `createDb()` with no url starts from this dump, because a cold PGlite start takes seconds. */
export function useMemorySnapshot(dump: Blob | undefined): void { memorySnapshot = dump; }

function pgliteDb(dataDir?: string, snapshot?: Blob): Db {
  if (dataDir) mkdirSync(dirname(dataDir), { recursive: true });
  const lite = dataDir ? new PGlite(dataDir) : new PGlite(snapshot ? { loadDataDir: snapshot } : {});
  return {
    kind: 'pglite',
    query: async (sql, params) => ({ rows: (await lite.query(sql, params as any[])).rows as any[] }),
    // PGlite holds one connection; transaction() queues, so concurrent callers serialise.
    tx: (fn) => lite.transaction(async (t) => fn({ query: async (sql, params) => ({ rows: (await t.query(sql, params as any[])).rows as any[] }) })),
    exec: async (sql) => { await lite.exec(sql); },
    close: () => lite.close(),
  };
}

/** Names the strict certificate check the driver already does for these modes, which also stops its startup warning. */
export const strictSsl = (url: string) => url.replace(/([?&]sslmode=)(?:prefer|require|verify-ca)(?=&|$)/, '$1verify-full');

function postgresDb(url: string): Db {
  pg.types.setTypeParser(20, (v) => Number(v));
  const pool = new pg.Pool({ connectionString: strictSsl(url), max: 10, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 15_000 });
  pool.on('error', () => { /* idle client errors must not crash the process */ });
  return {
    kind: 'postgres',
    query: async (sql, params) => ({ rows: (await pool.query(sql, params as any[])).rows }),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({ query: async (sql, params) => ({ rows: (await client.query(sql, params as any[])).rows }) });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch { /* connection already broken */ }
        throw e;
      } finally {
        client.release();
      }
    },
    exec: async (sql) => { await pool.query(sql); },
    close: () => pool.end(),
  };
}

/** No url or 'memory://' gives in-memory PGlite, 'file:path' persistent PGlite, postgres:// a pg Pool. */
export function createDb(url?: string): Db {
  if (!url) return pgliteDb(undefined, memorySnapshot);
  if (url === 'memory://' || url === 'memory:') return pgliteDb();
  if (url.startsWith('file:')) return pgliteDb(url.slice(5).replace(/^\/\//, ''));
  if (/^postgres(ql)?:\/\//.test(url)) return postgresDb(url);
  throw new Error(`Unsupported database url scheme: ${url.split(':')[0]}`);
}
