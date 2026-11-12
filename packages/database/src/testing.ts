import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import type { DatabaseConnection } from './client.js';
import { runMigrations } from './migrator.js';
import * as schema from './schema/index.js';

/**
 * Creates an isolated in-memory or directory-persisted real PostgreSQL (PGlite WASM) instance
 * with Phase 1 migrations and Row-Level Security policies applied.
 */
export async function createPgliteTestDatabase(dataDir?: string): Promise<DatabaseConnection> {
  if (dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const pglite = dataDir ? new PGlite(dataDir) : new PGlite();
  const db = drizzlePglite(pglite, { schema });

  const conn: DatabaseConnection = {
    db,
    rawRunner: {
      async execSql(sqlText: string) {
        await pglite.exec(sqlText);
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
      await pglite.close();
    },
  };

  await runMigrations(conn);
  return conn;
}
