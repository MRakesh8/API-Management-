import { createPgDatabase } from './client.js';
import { loadWorkspaceEnv } from './env.js';
import {
  getMigrationStatus,
  runMigrations,
  validateDatabaseUrl,
  verifySchemaAndRoles,
} from './migrator.js';

async function main(): Promise<void> {
  loadWorkspaceEnv();
  const hasMigrationUrl = Boolean(process.env['DATABASE_MIGRATION_URL']);
  const sourceVar = hasMigrationUrl ? 'DATABASE_MIGRATION_URL' : 'DATABASE_URL';
  const rawDatabaseUrl = process.env['DATABASE_MIGRATION_URL'] ?? process.env['DATABASE_URL'];
  if (!rawDatabaseUrl) {
    throw new Error(
      'DATABASE_MIGRATION_URL (or DATABASE_URL for local development) environment variable is required to run migrations.',
    );
  }

  const validated = validateDatabaseUrl(rawDatabaseUrl, sourceVar);
  if (validated.isPooledNeon) {
    process.stderr.write(
      `Warning: ${sourceVar} uses a Neon "-pooler" endpoint (${validated.redacted}). Use the direct (non-pooler) Neon connection string for migrations.\n`,
    );
  }

  process.stdout.write(`Connecting via ${sourceVar} -> ${validated.redacted}\n`);

  const conn = createPgDatabase(validated.url);
  try {
    const before = await getMigrationStatus(conn);
    process.stdout.write(
      `Migration status before run: ${before.applied.length}/${before.total} applied, ${before.pending.length} pending` +
        (before.pending.length > 0 ? ` (${before.pending.join(', ')})` : '') +
        '\n',
    );

    const applied = await runMigrations(conn);
    process.stdout.write(
      applied.length > 0
        ? `Newly applied migrations: ${applied.join(', ')}\n`
        : 'No pending migrations.\n',
    );

    const summary = await verifySchemaAndRoles(conn);
    if (summary.missingTables.length > 0 || summary.missingRoles.length > 0) {
      throw new Error(
        `Schema verification failed. Missing tables: [${summary.missingTables.join(', ')}]; missing roles: [${summary.missingRoles.join(', ')}].`,
      );
    }

    const insecureRoles = summary.roles.filter((r) => r.rolsuper || r.rolbypassrls);
    if (insecureRoles.length > 0) {
      throw new Error(
        `Runtime role security verification failed: ${insecureRoles.map((r) => r.rolname).join(', ')} must not have SUPERUSER or BYPASSRLS.`,
      );
    }

    process.stdout.write(
      `Verified schema: ${summary.tablesPresent.length} core tables present, ${summary.rlsEnabledTableCount} RLS-enabled tables, runtime roles [${summary.roles.map((r) => r.rolname).join(', ')}] verified.\n`,
    );
  } finally {
    await conn.close();
  }
}

main().catch((err: unknown) => {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const safeMessage = rawMessage.replace(
    /postgres(?:ql)?:\/\/[^\s'"<>]*@[^\s'"]+/gi,
    '[redacted-postgres-url]',
  );
  process.stderr.write(`Migration failed: ${safeMessage}\n`);
  process.exit(1);
});
