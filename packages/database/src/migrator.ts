import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { extractRows, type DatabaseConnection } from './client.js';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MIGRATIONS_DIR = path.resolve(CURRENT_DIR, '..', 'migrations');

export async function runMigrations(
  conn: DatabaseConnection,
  migrationsDir = DEFAULT_MIGRATIONS_DIR,
): Promise<string[]> {
  await conn.rawRunner.execSql(`
    CREATE TABLE IF NOT EXISTS _nova_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);

  const appliedRes = await conn.db.execute(sql`SELECT version FROM _nova_migrations ORDER BY version ASC`);
  const appliedSet = new Set(
    extractRows<{ version: string }>(appliedRes).map((row) => row.version),
  );

  const files = (await fs.readdir(migrationsDir))
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const newlyApplied: string[] = [];

  for (const file of files) {
    if (appliedSet.has(file)) {
      continue;
    }
    const fullPath = path.join(migrationsDir, file);
    const sqlText = await fs.readFile(fullPath, 'utf8');

    await conn.rawRunner.execSql('BEGIN;');
    try {
      await conn.rawRunner.execSql(sqlText);
      const escapedVersion = file.replace(/'/g, "''");
      await conn.rawRunner.execSql(
        `INSERT INTO _nova_migrations (version) VALUES ('${escapedVersion}');`,
      );
      await conn.rawRunner.execSql('COMMIT;');
      newlyApplied.push(file);
    } catch (err) {
      await conn.rawRunner.execSql('ROLLBACK;').catch(() => undefined);
      throw err;
    }
  }

  return newlyApplied;
}
