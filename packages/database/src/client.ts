import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { type PgliteDatabase } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import * as schema from './schema/index.js';

export type NovaDrizzleDb = NodePgDatabase<typeof schema> | PgliteDatabase<typeof schema>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type NovaTx = any;

export interface RawSqlRunner {
  execSql(sqlText: string): Promise<void>;
  execInTransaction?(fn: (execSql: (sqlText: string) => Promise<void>) => Promise<void>): Promise<void>;
}

export interface DatabaseConnection {
  db: NovaDrizzleDb;
  rawRunner: RawSqlRunner;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

export function createPgDatabase(connectionString: string): DatabaseConnection {
  const pool = new pg.Pool({
    connectionString,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });

  // Prevent unhandled 'error' events from crashing the process when Neon autosuspend closes idle connections.
  pool.on('error', () => {
    // Next checkout or ping() will transparently open a new connection.
  });

  const db = drizzlePg(pool, { schema });

  return {
    db,
    rawRunner: {
      async execSql(sqlText: string) {
        await pool.query(sqlText);
      },
      async execInTransaction(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await fn(async (sqlText: string) => {
            await client.query(sqlText);
          });
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw err;
        } finally {
          client.release();
        }
      },
    },
    async ping() {
      try {
        await db.execute(sql`SELECT 1`);
        return true;
      } catch {
        return false;
      }
    },
    async close() {
      await pool.end();
    },
  };
}

export function extractRows<T = Record<string, unknown>>(result: unknown): T[] {
  if (Array.isArray(result)) {
    return result as T[];
  }
  if (result && typeof result === 'object' && 'rows' in result && Array.isArray((result as { rows: unknown }).rows)) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}
