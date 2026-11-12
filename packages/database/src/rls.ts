import { sql } from 'drizzle-orm';
import { extractRows, type DatabaseConnection, type NovaDrizzleDb, type NovaTx } from './client.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type NovaRuntimeDbRole = 'nova_app' | 'nova_cp_runtime' | 'nova_gw_runtime';

export function assertValidUuid(id: string, label = 'UUID'): void {
  if (!UUID_REGEX.test(id)) {
    throw new Error(`Invalid ${label} format.`);
  }
}

/**
 * Executes a database operation inside a strict transaction-scoped tenant context.
 * Drops role to non-superuser `nova_app` (NOBYPASSRLS) and binds `app.current_user_id`
 * with `set_config(..., true)` (SET LOCAL) so pooled connections never leak tenant state.
 */
export async function withTenantTx<T>(
  db: NovaDrizzleDb,
  actorUserId: string,
  fn: (tx: NovaTx) => Promise<T>,
): Promise<T> {
  assertValidUuid(actorUserId, 'actorUserId');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (db as any).transaction(async (tx: NovaTx) => {
    await tx.execute(sql`SET LOCAL ROLE nova_app`);
    await tx.execute(sql`SELECT set_config('app.current_user_id', ${actorUserId}, true)`);
    return fn(tx);
  });
}

/**
 * Executes a read/write query explicitly as `nova_app` WITHOUT setting `app.current_user_id`.
 * Useful for proving Row-Level Security denies access when tenant context is absent.
 */
export async function withGuestRlsTx<T>(
  db: NovaDrizzleDb,
  fn: (tx: NovaTx) => Promise<T>,
): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (db as any).transaction(async (tx: NovaTx) => {
    await tx.execute(sql`SET LOCAL ROLE nova_app`);
    await tx.execute(sql`SELECT set_config('app.current_user_id', '', true)`);
    return fn(tx);
  });
}

/**
 * Executes a database transaction under a strictly allowlisted runtime role
 * (for least-privilege verification and role-isolation testing).
 */
export async function withRoleTx<T>(
  db: NovaDrizzleDb,
  role: NovaRuntimeDbRole,
  fn: (tx: NovaTx) => Promise<T>,
): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (db as any).transaction(async (tx: NovaTx) => {
    switch (role) {
      case 'nova_app':
        await tx.execute(sql`SET LOCAL ROLE nova_app`);
        break;
      case 'nova_cp_runtime':
        await tx.execute(sql`SET LOCAL ROLE nova_cp_runtime`);
        break;
      case 'nova_gw_runtime':
        await tx.execute(sql`SET LOCAL ROLE nova_gw_runtime`);
        break;
    }
    return fn(tx);
  });
}

/**
 * Verifies the active PostgreSQL connection user is NOT a superuser and does NOT have BYPASSRLS.
 */
export async function assertNonSuperuserDbRole(conn: DatabaseConnection): Promise<{
  currentUser: string;
}> {
  const res = await conn.db.execute(sql`
    SELECT current_user AS role_name, r.rolsuper, r.rolbypassrls
    FROM pg_roles r
    WHERE r.rolname = current_user
    LIMIT 1
  `);
  const rows = extractRows<{ role_name: string; rolsuper: boolean; rolbypassrls: boolean }>(res);
  const row = rows[0];
  if (!row) {
    throw new Error('Unable to inspect current database role privileges.');
  }
  if (row.rolsuper || row.rolbypassrls) {
    throw new Error(
      `Insecure database runtime role "${row.role_name}": runtime services must not connect as a superuser or BYPASSRLS role.`,
    );
  }
  return { currentUser: row.role_name };
}
