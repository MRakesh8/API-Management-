import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { extractRows, type DatabaseConnection } from './client.js';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MIGRATIONS_DIR = path.resolve(CURRENT_DIR, '..', 'migrations');

export const EXPECTED_CORE_TABLES = [
  'users',
  'oauth_accounts',
  'sessions',
  'projects',
  'project_api_keys',
  'audit_logs',
  'providers',
  'model_registry',
  'api_groups',
  'provider_credentials',
  'credential_fingerprints',
  'group_credentials',
  'routing_policies',
  'gateway_requests',
  'credential_health_checks',
] as const;

export const EXPECTED_RUNTIME_ROLES = ['nova_app', 'nova_cp_runtime', 'nova_gw_runtime'] as const;

export interface ValidatedDatabaseUrl {
  url: string;
  redacted: string;
  hostname: string;
  database: string;
  isPooledNeon: boolean;
}

export interface MigrationStatus {
  applied: string[];
  pending: string[];
  total: number;
}

export interface SchemaVerificationSummary {
  tablesPresent: string[];
  missingTables: string[];
  roles: Array<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>;
  missingRoles: string[];
  rlsEnabledTableCount: number;
}

/**
 * Redacts credentials from a database or Redis URL for safe diagnostic logging.
 */
export function redactConnectionUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const userPart = parsed.username ? `${parsed.username}@` : '';
    const portPart = parsed.port ? `:${parsed.port}` : '';
    return `${parsed.protocol}//${userPart}${parsed.hostname}${portPart}${parsed.pathname}`;
  } catch {
    return '[invalid-connection-url]';
  }
}

/**
 * Validates that a PostgreSQL connection string is a real postgresql:// or postgres:// URI
 * and not a copied JavaScript/psql snippet or placeholder, without leaking secrets in errors.
 */
export function validateDatabaseUrl(rawUrl: string, envVarName = 'DATABASE_URL'): ValidatedDatabaseUrl {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error(`${envVarName} is empty. Provide a valid postgresql:// connection URI.`);
  }

  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    throw new Error(
      `${envVarName} appears to be wrapped in quotes. Remove surrounding quotes so it starts with postgresql://.`,
    );
  }

  if (/[\r\n]/.test(trimmed) || /\b(import|const|let|var|psql)\b|neon\s*\(/i.test(trimmed)) {
    throw new Error(
      `${envVarName} appears to contain a code or CLI snippet instead of a raw PostgreSQL URI (must start with postgresql:// or postgres://).`,
    );
  }

  if (!/^postgres(?:ql)?:\/\//i.test(trimmed)) {
    throw new Error(
      `${envVarName} must start with postgresql:// or postgres:// (got an invalid scheme or snippet).`,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${envVarName} is not a well-formed URL.`);
  }

  const hostname = parsed.hostname.trim();
  if (!hostname || hostname.toLowerCase() === 'base' || /placeholder|^<.*>$/i.test(hostname)) {
    throw new Error(`${envVarName} has an invalid or placeholder hostname "${hostname || '(empty)'}".`);
  }

  const database = parsed.pathname.replace(/^\/+/, '');
  if (!database) {
    throw new Error(`${envVarName} must include a database name in the URL path (e.g. /neondb).`);
  }

  return {
    url: trimmed,
    redacted: redactConnectionUrl(trimmed),
    hostname,
    database,
    isPooledNeon: hostname.includes('-pooler.'),
  };
}

async function listMigrationFiles(migrationsDir: string): Promise<string[]> {
  return (await fs.readdir(migrationsDir))
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));
}

export async function getMigrationStatus(
  conn: DatabaseConnection,
  migrationsDir = DEFAULT_MIGRATIONS_DIR,
): Promise<MigrationStatus> {
  const files = await listMigrationFiles(migrationsDir);
  const tableCheck = await conn.db.execute(sql`
    SELECT to_regclass('public._nova_migrations') IS NOT NULL AS exists
  `);
  const hasTable = extractRows<{ exists: boolean }>(tableCheck)[0]?.exists === true;

  if (!hasTable) {
    return { applied: [], pending: files, total: files.length };
  }

  const appliedRes = await conn.db.execute(
    sql`SELECT version FROM _nova_migrations ORDER BY version ASC`,
  );
  const applied = extractRows<{ version: string }>(appliedRes).map((row) => row.version);
  const appliedSet = new Set(applied);
  const pending = files.filter((f) => !appliedSet.has(f));

  return { applied, pending, total: files.length };
}

export async function verifySchemaAndRoles(
  conn: DatabaseConnection,
): Promise<SchemaVerificationSummary> {
  const tablesRes = await conn.db.execute(sql`
    SELECT tablename, rowsecurity
    FROM pg_tables
    WHERE schemaname = 'public'
  `);
  const tableRows = extractRows<{ tablename: string; rowsecurity: boolean }>(tablesRes);
  const tableMap = new Map(tableRows.map((r) => [r.tablename, r.rowsecurity]));

  const tablesPresent = EXPECTED_CORE_TABLES.filter((t) => tableMap.has(t));
  const missingTables = EXPECTED_CORE_TABLES.filter((t) => !tableMap.has(t));
  const rlsEnabledTableCount = tableRows.filter((r) => r.rowsecurity).length;

  const rolesRes = await conn.db.execute(sql`
    SELECT rolname, rolsuper, rolbypassrls
    FROM pg_roles
    WHERE rolname IN ('nova_app', 'nova_cp_runtime', 'nova_gw_runtime')
    ORDER BY rolname ASC
  `);
  const roles = extractRows<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>(rolesRes);
  const foundRoleSet = new Set(roles.map((r) => r.rolname));
  const missingRoles = EXPECTED_RUNTIME_ROLES.filter((r) => !foundRoleSet.has(r));

  return {
    tablesPresent,
    missingTables,
    roles,
    missingRoles,
    rlsEnabledTableCount,
  };
}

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

  const files = await listMigrationFiles(migrationsDir);
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (appliedSet.has(file)) {
      continue;
    }
    const fullPath = path.join(migrationsDir, file);
    const sqlText = await fs.readFile(fullPath, 'utf8');
    const escapedVersion = file.replace(/'/g, "''");
    const recordSql = `INSERT INTO _nova_migrations (version) VALUES ('${escapedVersion}');`;

    if (conn.rawRunner.execInTransaction) {
      await conn.rawRunner.execInTransaction(async (execSql) => {
        await execSql(sqlText);
        await execSql(recordSql);
      });
    } else {
      await conn.rawRunner.execSql('BEGIN;');
      try {
        await conn.rawRunner.execSql(sqlText);
        await conn.rawRunner.execSql(recordSql);
        await conn.rawRunner.execSql('COMMIT;');
      } catch (err) {
        await conn.rawRunner.execSql('ROLLBACK;').catch(() => undefined);
        throw err;
      }
    }

    newlyApplied.push(file);
  }

  return newlyApplied;
}
