export { sql } from 'drizzle-orm';
export {
  createPgDatabase,
  extractRows,
  type DatabaseConnection,
  type NovaDrizzleDb,
  type NovaTx,
  type RawSqlRunner,
} from './client.js';
export { loadWorkspaceEnv } from './env.js';
export { DEFAULT_MIGRATIONS_DIR, runMigrations } from './migrator.js';
export {
  listAuditLogsForActor,
  type AuditLogDto,
} from './repositories/audit.repository.js';
export {
  AccountEmailConflictError,
  listUserSessions,
  lookupSessionByTokenHash,
  revokeSessionForUser,
  upsertGoogleUserAndCreateSession,
  UserSuspendedError,
  type LookedUpSession,
  type SessionSummaryDto,
  type UpsertedGoogleLoginResult,
  type UpsertGoogleLoginInput,
} from './repositories/auth.repository.js';
export {
  createProjectKeyForOwner,
  listProjectKeyHashesForOwner,
  listProjectKeysForOwner,
  lookupGatewayProjectKey,
  revokeProjectKeyForOwner,
  rotateProjectKeyForOwner,
  touchGatewayProjectKey,
  type CreateProjectKeyMaterial,
  type GatewayProjectKeyLookupResult,
  type ProjectApiKeyDto,
} from './repositories/projectKeys.repository.js';
export {
  createProjectForOwner,
  getProjectForOwner,
  listProjectsForOwner,
  updateProjectForOwner,
  type CreateProjectInput,
  type ProjectDto,
  type UpdateProjectInput,
} from './repositories/projects.repository.js';
export {
  assertNonSuperuserDbRole,
  assertValidUuid,
  withGuestRlsTx,
  withRoleTx,
  withTenantTx,
  type NovaRuntimeDbRole,
} from './rls.js';
export * from './schema/index.js';
export { createPgliteTestDatabase } from './testing.js';
