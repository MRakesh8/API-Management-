import { createPgDatabase } from './client.js';
import { loadWorkspaceEnv } from './env.js';
import { runMigrations } from './migrator.js';

async function main(): Promise<void> {
  loadWorkspaceEnv();
  const databaseUrl = process.env['DATABASE_MIGRATION_URL'] ?? process.env['DATABASE_URL'];
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required to run migrations.');
  }

  const conn = createPgDatabase(databaseUrl);
  try {
    const applied = await runMigrations(conn);
    process.stdout.write(
      applied.length > 0
        ? `Applied migrations: ${applied.join(', ')}\n`
        : 'No pending migrations.\n',
    );
  } finally {
    await conn.close();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`Migration failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
