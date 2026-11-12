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
    connectionTimeoutMillis: 5_000,
  });

  const db = drizzlePg(pool, { schema });

  return {
    db,
    rawRunner: {
      async execSql(sqlText: string) {
        await pool.query(sqlText);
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
