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
  getProviderById,
  getProviderBySlug,
  listActiveProviders,
  listAllCatalogModels,
  listModelsForProvider,
  type ModelRegistryDto,
  type ProviderCatalogDto,
} from './repositories/providers.repository.js';
export {
  applyValidationCas,
  checkFingerprintDuplicate,
  ConcurrentModificationError,
  createCredential,
  deleteCredential,
  DuplicateCredentialError,
  getCredentialById,
  getCredentialSecretMaterial,
  listCredentialsForProject,
  rotateCredential,
  StaleValidationConflictError,
  updateCredentialMetadata,
  type CreateCredentialInput,
  type CredentialSecretMaterial,
  type FingerprintPair,
  type ProviderCredentialDto,
  type RotateCredentialInput,
  type UpdateCredentialMetadataInput,
  type ValidationCasInput,
} from './repositories/credentials.repository.js';
export {
  assignCredentialToGroup,
  createGroup,
  deleteGroup,
  DuplicateGroupAssignmentError,
  DuplicateGroupNameError,
  getGroupById,
  listGroupsForProject,
  unassignCredentialFromGroup,
  updateGroup,
  updateGroupCredentialAssignment,
  type ApiGroupDto,
  type AssignedCredentialDto,
  type AssignCredentialInput,
  type CreateApiGroupInput,
  type GroupComposition,
  type UpdateApiGroupInput,
  type UpdateAssignmentInput,
} from './repositories/groups.repository.js';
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
