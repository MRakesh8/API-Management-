import { and, desc, eq, isNull, lte, ne, or, sql } from 'drizzle-orm';
import type { NovaDrizzleDb } from '../client.js';
import { assertValidUuid, withTenantTx } from '../rls.js';
import {
  auditLogs,
  credentialFingerprints,
  projects,
  providerCredentials,
  providers,
  type ProviderCredentialRow,
  type ProviderRow,
} from '../schema/index.js';

export interface ProviderCredentialDto {
  id: string;
  projectId: string;
  providerId: string;
  providerSlug: string;
  providerDisplayName: string;
  label: string;
  keyMask: string;
  keyVersion: number;
  secretVersion: number;
  secretFingerprint: string;
  fingerprintVersion: number;
  quotaScopeTag: string | null;
  status: 'active' | 'disabled';
  validationStatus: 'untested' | 'valid' | 'invalid' | 'error';
  lastValidatedAt: Date | null;
  lastValidationStartedAt: Date | null;
  lastValidationError: string | null;
  discoveredModels: Record<string, unknown>[];
  healthStatus: 'healthy' | 'degraded' | 'unhealthy' | 'unknown' | 'disabled';
  lastHealthCheckedAt: Date | null;
  lastHealthyAt: Date | null;
  consecutiveFailureCount: number;
  lastFailureReason: string | null;
  lastFailureClassification: string | null;
  healthLatencyMs: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CredentialSecretMaterial {
  id: string;
  projectId: string;
  ownerUserId: string;
  providerId: string;
  providerSlug: string;
  supportsValidation: boolean;
  label: string;
  keyMask: string;
  encryptedSecret: string;
  wrappedDek: string;
  keyVersion: number;
  secretVersion: number;
  secretFingerprint: string;
  fingerprintVersion: number;
  quotaScopeTag: string | null;
  status: 'active' | 'disabled';
  validationStatus: 'untested' | 'valid' | 'invalid' | 'error';
}

export interface FingerprintPair {
  fingerprintVersion: number;
  fingerprint: string;
}

export interface CreateCredentialInput {
  credentialId?: string;
  projectId: string;
  providerId: string;
  label: string;
  keyMask: string;
  encryptedSecret: string;
  wrappedDek: string;
  keyVersion: number;
  secretVersion?: number;
  secretFingerprint: string;
  fingerprintVersion: number;
  quotaScopeTag?: string | null;
  status?: 'active' | 'disabled';
  validationStatus?: 'untested' | 'valid' | 'invalid' | 'error';
  lastValidatedAt?: Date | null;
  lastValidationStartedAt?: Date | null;
  lastValidationError?: string | null;
  discoveredModels?: Record<string, unknown>[];
  fingerprintPairs: FingerprintPair[];
}

export interface UpdateCredentialMetadataInput {
  label?: string;
  status?: 'active' | 'disabled';
  quotaScopeTag?: string | null;
}

export interface RotateCredentialInput {
  keyMask: string;
  encryptedSecret: string;
  wrappedDek: string;
  keyVersion: number;
  secretFingerprint: string;
  fingerprintVersion: number;
  capturedSecretVersion: number;
  validationStatus?: 'untested' | 'valid' | 'invalid' | 'error';
  lastValidatedAt?: Date | null;
  lastValidationStartedAt?: Date | null;
  lastValidationError?: string | null;
  discoveredModels?: Record<string, unknown>[];
  fingerprintPairs: FingerprintPair[];
}

export interface ValidationCasInput {
  credentialId: string;
  projectId: string;
  expectedSecretVersion: number;
  expectedFingerprint: string;
  expectedFingerprintVersion: number;
  probeStartedAt: Date;
  validationStatus: 'valid' | 'invalid' | 'error';
  validatedAt: Date;
  validationError: string | null;
  discoveredModels: Record<string, unknown>[];
  missingFingerprintPairs?: FingerprintPair[];
}

export class DuplicateCredentialError extends Error {
  readonly code = 'DUPLICATE_CREDENTIAL';
  constructor(message = 'A credential with this secret already exists in this project and provider.') {
    super(message);
    this.name = 'DuplicateCredentialError';
  }
}

export class ConcurrentModificationError extends Error {
  readonly code = 'CONCURRENT_MODIFICATION';
  constructor(message = 'Credential was modified concurrently. Please refresh and retry.') {
    super(message);
    this.name = 'ConcurrentModificationError';
  }
}

export class StaleValidationConflictError extends Error {
  readonly code = 'STALE_VALIDATION_CONFLICT';
  constructor(
    readonly currentCredential: ProviderCredentialDto,
    message = 'Validation probe completed against a stale secret version or newer probe.',
  ) {
    super(message);
    this.name = 'StaleValidationConflictError';
  }
}

export class ProjectNotFoundError extends Error {
  readonly code = 'PROJECT_NOT_FOUND';
  constructor(message = 'Project not found.') {
    super(message);
    this.name = 'ProjectNotFoundError';
  }
}

export class ProviderNotFoundError extends Error {
  readonly code = 'PROVIDER_NOT_FOUND';
  constructor(message = 'Provider not found.') {
    super(message);
    this.name = 'ProviderNotFoundError';
  }
}

export function toCredentialDto(
  row: ProviderCredentialRow,
  provider?: Pick<ProviderRow, 'slug' | 'displayName'>,
): ProviderCredentialDto {
  return {
    id: row.id,
    projectId: row.projectId,
    providerId: row.providerId,
    providerSlug: provider?.slug ?? '',
    providerDisplayName: provider?.displayName ?? '',
    label: row.label,
    keyMask: row.keyMask,
    keyVersion: row.keyVersion,
    secretVersion: row.secretVersion,
    secretFingerprint: row.secretFingerprint,
    fingerprintVersion: row.fingerprintVersion,
    quotaScopeTag: row.quotaScopeTag,
    status: row.status as 'active' | 'disabled',
    validationStatus: row.validationStatus as 'untested' | 'valid' | 'invalid' | 'error',
    lastValidatedAt: row.lastValidatedAt,
    lastValidationStartedAt: row.lastValidationStartedAt,
    lastValidationError: row.lastValidationError,
    discoveredModels: (row.discoveredModelsJson ?? []) as Record<string, unknown>[],
    healthStatus: (row.healthStatus ?? 'unknown') as
      | 'healthy'
      | 'degraded'
      | 'unhealthy'
      | 'unknown'
      | 'disabled',
    lastHealthCheckedAt: row.lastHealthCheckedAt ?? null,
    lastHealthyAt: row.lastHealthyAt ?? null,
    consecutiveFailureCount: row.consecutiveFailureCount ?? 0,
    lastFailureReason: row.lastFailureReason ?? null,
    lastFailureClassification: row.lastFailureClassification ?? null,
    healthLatencyMs: row.healthLatencyMs ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listCredentialsForProject(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
): Promise<ProviderCredentialDto[]> {
  assertValidUuid(projectId, 'projectId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select({
        cred: providerCredentials,
        providerSlug: providers.slug,
        providerDisplayName: providers.displayName,
      })
      .from(providerCredentials)
      .innerJoin(providers, eq(providers.id, providerCredentials.providerId))
      .where(
        and(
          eq(providerCredentials.projectId, projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
        ),
      )
      .orderBy(desc(providerCredentials.createdAt));

    type CredJoinRow = {
      cred: ProviderCredentialRow;
      providerSlug: string;
      providerDisplayName: string;
    };
    return (rows as CredJoinRow[]).map((r) =>
      toCredentialDto(r.cred, {
        slug: r.providerSlug,
        displayName: r.providerDisplayName,
      }),
    );
  });
}

export async function getCredentialById(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  credentialId: string,
): Promise<ProviderCredentialDto | null> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(credentialId, 'credentialId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select({
        cred: providerCredentials,
        providerSlug: providers.slug,
        providerDisplayName: providers.displayName,
      })
      .from(providerCredentials)
      .innerJoin(providers, eq(providers.id, providerCredentials.providerId))
      .where(
        and(
          eq(providerCredentials.id, credentialId),
          eq(providerCredentials.projectId, projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
        ),
      )
      .limit(1);

    const r = rows[0];
    return r
      ? toCredentialDto(r.cred, {
          slug: r.providerSlug,
          displayName: r.providerDisplayName,
        })
      : null;
  });
}

export async function getCredentialSecretMaterial(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  credentialId: string,
): Promise<CredentialSecretMaterial | null> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(credentialId, 'credentialId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select({
        cred: providerCredentials,
        providerSlug: providers.slug,
        supportsValidation: providers.supportsValidation,
      })
      .from(providerCredentials)
      .innerJoin(providers, eq(providers.id, providerCredentials.providerId))
      .where(
        and(
          eq(providerCredentials.id, credentialId),
          eq(providerCredentials.projectId, projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
        ),
      )
      .limit(1);

    const r = rows[0];
    if (!r) return null;
    return {
      id: r.cred.id,
      projectId: r.cred.projectId,
      ownerUserId: r.cred.ownerUserId,
      providerId: r.cred.providerId,
      providerSlug: r.providerSlug,
      supportsValidation: r.supportsValidation,
      label: r.cred.label,
      keyMask: r.cred.keyMask,
      encryptedSecret: r.cred.encryptedSecret,
      wrappedDek: r.cred.wrappedDek,
      keyVersion: r.cred.keyVersion,
      secretVersion: r.cred.secretVersion,
      secretFingerprint: r.cred.secretFingerprint,
      fingerprintVersion: r.cred.fingerprintVersion,
      quotaScopeTag: r.cred.quotaScopeTag,
      status: r.cred.status as 'active' | 'disabled',
      validationStatus: r.cred.validationStatus as 'untested' | 'valid' | 'invalid' | 'error',
    };
  });
}

export async function checkFingerprintDuplicate(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  providerId: string,
  fingerprintPairs: FingerprintPair[],
  excludeCredentialId?: string,
): Promise<boolean> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(providerId, 'providerId');
  if (fingerprintPairs.length === 0) return false;

  return withTenantTx(db, actorUserId, async (tx) => {
    const pairConditions = fingerprintPairs.map((p) =>
      and(
        eq(credentialFingerprints.fingerprintVersion, p.fingerprintVersion),
        eq(credentialFingerprints.fingerprint, p.fingerprint),
      ),
    );

    const baseConditions = [
      eq(credentialFingerprints.projectId, projectId),
      eq(credentialFingerprints.providerId, providerId),
      eq(credentialFingerprints.ownerUserId, actorUserId),
      or(...pairConditions),
    ];

    if (excludeCredentialId) {
      assertValidUuid(excludeCredentialId, 'excludeCredentialId');
      baseConditions.push(ne(credentialFingerprints.credentialId, excludeCredentialId));
    }

    const rows = await tx
      .select({ id: credentialFingerprints.id })
      .from(credentialFingerprints)
      .where(and(...baseConditions))
      .limit(1);

    return rows.length > 0;
  });
}

export async function createCredential(
  db: NovaDrizzleDb,
  actorUserId: string,
  input: CreateCredentialInput,
): Promise<ProviderCredentialDto> {
  assertValidUuid(input.projectId, 'projectId');
  assertValidUuid(input.providerId, 'providerId');
  const credentialId = input.credentialId ?? crypto.randomUUID();
  assertValidUuid(credentialId, 'credentialId');

  return withTenantTx(db, actorUserId, async (tx) => {
    // 1. Verify project exists & is active
    const projRows = await tx
      .select({ id: projects.id, status: projects.status })
      .from(projects)
      .where(and(eq(projects.id, input.projectId), eq(projects.ownerUserId, actorUserId)))
      .limit(1);
    const proj = projRows[0];
    if (!proj) {
      throw new ProjectNotFoundError();
    }
    if (proj.status !== 'active') {
      throw new Error('Project is not active.');
    }

    // 2. Fetch provider info
    const provRows = await tx
      .select()
      .from(providers)
      .where(eq(providers.id, input.providerId))
      .limit(1);
    const prov = provRows[0];
    if (!prov) {
      throw new ProviderNotFoundError();
    }

    // 3. Early duplicate check
    if (input.fingerprintPairs.length > 0) {
      const pairConditions = input.fingerprintPairs.map((p) =>
        and(
          eq(credentialFingerprints.fingerprintVersion, p.fingerprintVersion),
          eq(credentialFingerprints.fingerprint, p.fingerprint),
        ),
      );
      const dupRows = await tx
        .select({ id: credentialFingerprints.id })
        .from(credentialFingerprints)
        .where(
          and(
            eq(credentialFingerprints.projectId, input.projectId),
            eq(credentialFingerprints.providerId, input.providerId),
            eq(credentialFingerprints.ownerUserId, actorUserId),
            or(...pairConditions),
          ),
        )
        .limit(1);

      if (dupRows.length > 0) {
        throw new DuplicateCredentialError();
      }
    }

    try {
      // 4. Insert into provider_credentials
      const insertedCred = await tx
        .insert(providerCredentials)
        .values({
          id: credentialId,
          projectId: input.projectId,
          ownerUserId: actorUserId,
          providerId: input.providerId,
          label: input.label.trim(),
          keyMask: input.keyMask,
          encryptedSecret: input.encryptedSecret,
          wrappedDek: input.wrappedDek,
          keyVersion: input.keyVersion,
          secretVersion: input.secretVersion ?? 1,
          secretFingerprint: input.secretFingerprint,
          fingerprintVersion: input.fingerprintVersion,
          quotaScopeTag: input.quotaScopeTag ?? null,
          status: input.status ?? 'active',
          validationStatus: input.validationStatus ?? 'untested',
          lastValidatedAt: input.lastValidatedAt ?? null,
          lastValidationStartedAt: input.lastValidationStartedAt ?? null,
          lastValidationError: input.lastValidationError ?? null,
          discoveredModelsJson: input.discoveredModels ?? [],
        })
        .returning();

      const credRow = insertedCred[0];
      if (!credRow) {
        throw new Error('Failed to insert credential row.');
      }

      // 5. Insert all fingerprint versions into credential_fingerprints
      if (input.fingerprintPairs.length > 0) {
        await tx.insert(credentialFingerprints).values(
          input.fingerprintPairs.map((fp) => ({
            projectId: input.projectId,
            ownerUserId: actorUserId,
            providerId: input.providerId,
            credentialId,
            fingerprintVersion: fp.fingerprintVersion,
            fingerprint: fp.fingerprint,
          })),
        );
      }

      // 6. Audit log
      await tx.insert(auditLogs).values({
        actorUserId,
        projectId: input.projectId,
        action: 'credential.created',
        resourceType: 'provider_credential',
        resourceId: credentialId,
        metadataJson: {
          providerSlug: prov.slug,
          label: input.label.trim(),
          keyMask: input.keyMask,
          validationStatus: input.validationStatus ?? 'untested',
        },
      });

      return toCredentialDto(credRow, prov);
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && 'code' in err && (err as { code: string }).code === '23505') {
        throw new DuplicateCredentialError();
      }
      throw err;
    }
  });
}

export async function updateCredentialMetadata(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  credentialId: string,
  input: UpdateCredentialMetadataInput,
): Promise<ProviderCredentialDto | null> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(credentialId, 'credentialId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const patch: Partial<typeof providerCredentials.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.label !== undefined) patch.label = input.label.trim();
    if (input.status !== undefined) patch.status = input.status;
    if (input.quotaScopeTag !== undefined) patch.quotaScopeTag = input.quotaScopeTag;

    const updated = await tx
      .update(providerCredentials)
      .set(patch)
      .where(
        and(
          eq(providerCredentials.id, credentialId),
          eq(providerCredentials.projectId, projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
        ),
      )
      .returning();

    const row = updated[0];
    if (!row) return null;

    const provRows = await tx
      .select({ slug: providers.slug, displayName: providers.displayName })
      .from(providers)
      .where(eq(providers.id, row.providerId))
      .limit(1);

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId,
      action: 'credential.updated',
      resourceType: 'provider_credential',
      resourceId: credentialId,
      metadataJson: {
        label: row.label,
        status: row.status,
      },
    });

    return toCredentialDto(row, provRows[0]);
  });
}

export async function rotateCredential(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  credentialId: string,
  input: RotateCredentialInput,
): Promise<ProviderCredentialDto> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(credentialId, 'credentialId');

  return withTenantTx(db, actorUserId, async (tx) => {
    // 1. Fetch existing credential to check provider and existence
    const existingRows = await tx
      .select({
        cred: providerCredentials,
        providerSlug: providers.slug,
        providerDisplayName: providers.displayName,
      })
      .from(providerCredentials)
      .innerJoin(providers, eq(providers.id, providerCredentials.providerId))
      .where(
        and(
          eq(providerCredentials.id, credentialId),
          eq(providerCredentials.projectId, projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
        ),
      )
      .limit(1);

    const existing = existingRows[0];
    if (!existing) {
      throw new Error('Credential not found.');
    }

    // 2. Early duplicate check against other credentials in project+provider
    if (input.fingerprintPairs.length > 0) {
      const pairConditions = input.fingerprintPairs.map((p) =>
        and(
          eq(credentialFingerprints.fingerprintVersion, p.fingerprintVersion),
          eq(credentialFingerprints.fingerprint, p.fingerprint),
        ),
      );
      const dupRows = await tx
        .select({ id: credentialFingerprints.id })
        .from(credentialFingerprints)
        .where(
          and(
            eq(credentialFingerprints.projectId, projectId),
            eq(credentialFingerprints.providerId, existing.cred.providerId),
            eq(credentialFingerprints.ownerUserId, actorUserId),
            ne(credentialFingerprints.credentialId, credentialId),
            or(...pairConditions),
          ),
        )
        .limit(1);

      if (dupRows.length > 0) {
        throw new DuplicateCredentialError();
      }
    }

    try {
      // 3. Optimistic Concurrency Control update on provider_credentials
      // Does NOT alter status!
      const updated = await tx
        .update(providerCredentials)
        .set({
          keyMask: input.keyMask,
          encryptedSecret: input.encryptedSecret,
          wrappedDek: input.wrappedDek,
          keyVersion: input.keyVersion,
          secretVersion: sql`${providerCredentials.secretVersion} + 1`,
          secretFingerprint: input.secretFingerprint,
          fingerprintVersion: input.fingerprintVersion,
          validationStatus: input.validationStatus ?? 'untested',
          lastValidatedAt: input.lastValidatedAt ?? null,
          lastValidationStartedAt: input.lastValidationStartedAt ?? null,
          lastValidationError: input.lastValidationError ?? null,
          discoveredModelsJson: input.discoveredModels ?? [],
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(providerCredentials.id, credentialId),
            eq(providerCredentials.projectId, projectId),
            eq(providerCredentials.ownerUserId, actorUserId),
            eq(providerCredentials.secretVersion, input.capturedSecretVersion),
          ),
        )
        .returning();

      const updatedRow = updated[0];
      if (!updatedRow) {
        // Re-check row
        const recheck = await tx
          .select({ id: providerCredentials.id })
          .from(providerCredentials)
          .where(
            and(
              eq(providerCredentials.id, credentialId),
              eq(providerCredentials.projectId, projectId),
              eq(providerCredentials.ownerUserId, actorUserId),
            ),
          )
          .limit(1);

        if (recheck.length === 0) {
          throw new Error('Credential not found.');
        }
        throw new ConcurrentModificationError();
      }

      // 4. Update fingerprints: delete old for this credential, insert new
      await tx
        .delete(credentialFingerprints)
        .where(eq(credentialFingerprints.credentialId, credentialId));

      if (input.fingerprintPairs.length > 0) {
        await tx.insert(credentialFingerprints).values(
          input.fingerprintPairs.map((fp) => ({
            projectId,
            ownerUserId: actorUserId,
            providerId: updatedRow.providerId,
            credentialId,
            fingerprintVersion: fp.fingerprintVersion,
            fingerprint: fp.fingerprint,
          })),
        );
      }

      // 5. Audit log
      await tx.insert(auditLogs).values({
        actorUserId,
        projectId,
        action: 'credential.rotated',
        resourceType: 'provider_credential',
        resourceId: credentialId,
        metadataJson: {
          newSecretVersion: updatedRow.secretVersion,
          keyMask: input.keyMask,
          validationStatus: input.validationStatus ?? 'untested',
        },
      });

      return toCredentialDto(updatedRow, {
        slug: existing.providerSlug,
        displayName: existing.providerDisplayName,
      });
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && 'code' in err && (err as { code: string }).code === '23505') {
        throw new DuplicateCredentialError();
      }
      throw err;
    }
  });
}

export async function applyValidationCas(
  db: NovaDrizzleDb,
  actorUserId: string,
  input: ValidationCasInput,
): Promise<{ ok: true; credential: ProviderCredentialDto } | { ok: false; reason: 'not_found' } | { ok: false; reason: 'stale_conflict'; currentCredential: ProviderCredentialDto }> {
  assertValidUuid(input.projectId, 'projectId');
  assertValidUuid(input.credentialId, 'credentialId');

  return withTenantTx(db, actorUserId, async (tx) => {
    // Conditional CAS update - NEVER touches status
    const updated = await tx
      .update(providerCredentials)
      .set({
        validationStatus: input.validationStatus,
        lastValidatedAt: input.validatedAt,
        lastValidationStartedAt: input.probeStartedAt,
        lastValidationError: input.validationError,
        discoveredModelsJson: input.discoveredModels,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(providerCredentials.id, input.credentialId),
          eq(providerCredentials.projectId, input.projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
          eq(providerCredentials.secretVersion, input.expectedSecretVersion),
          eq(providerCredentials.secretFingerprint, input.expectedFingerprint),
          eq(providerCredentials.fingerprintVersion, input.expectedFingerprintVersion),
          or(
            isNull(providerCredentials.lastValidationStartedAt),
            lte(providerCredentials.lastValidationStartedAt, input.probeStartedAt),
          ),
        ),
      )
      .returning();

    const row = updated[0];
    if (!row) {
      // 0 rows updated: inspect why
      const currentRows = await tx
        .select({
          cred: providerCredentials,
          providerSlug: providers.slug,
          providerDisplayName: providers.displayName,
        })
        .from(providerCredentials)
        .innerJoin(providers, eq(providers.id, providerCredentials.providerId))
        .where(
          and(
            eq(providerCredentials.id, input.credentialId),
            eq(providerCredentials.projectId, input.projectId),
            eq(providerCredentials.ownerUserId, actorUserId),
          ),
        )
        .limit(1);

      const cur = currentRows[0];
      if (!cur) {
        return { ok: false, reason: 'not_found' };
      }

      await tx.insert(auditLogs).values({
        actorUserId,
        projectId: input.projectId,
        action: 'credential.validation_stale_discarded',
        resourceType: 'provider_credential',
        resourceId: input.credentialId,
        metadataJson: {
          expectedSecretVersion: input.expectedSecretVersion,
          currentSecretVersion: cur.cred.secretVersion,
          reason: 'secret_version_or_probe_timestamp_mismatch',
        },
      });

      return {
        ok: false,
        reason: 'stale_conflict',
        currentCredential: toCredentialDto(cur.cred, {
          slug: cur.providerSlug,
          displayName: cur.providerDisplayName,
        }),
      };
    }

    // 1 row updated: optionally append missing fingerprint versions
    if (input.missingFingerprintPairs && input.missingFingerprintPairs.length > 0) {
      for (const fp of input.missingFingerprintPairs) {
        await tx
          .insert(credentialFingerprints)
          .values({
            projectId: input.projectId,
            ownerUserId: actorUserId,
            providerId: row.providerId,
            credentialId: input.credentialId,
            fingerprintVersion: fp.fingerprintVersion,
            fingerprint: fp.fingerprint,
          })
          .onConflictDoNothing();
      }
    }

    const provRows = await tx
      .select({ slug: providers.slug, displayName: providers.displayName })
      .from(providers)
      .where(eq(providers.id, row.providerId))
      .limit(1);

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId: input.projectId,
      action: 'credential.validated',
      resourceType: 'provider_credential',
      resourceId: input.credentialId,
      metadataJson: {
        secretVersion: row.secretVersion,
        validationStatus: input.validationStatus,
      },
    });

    return {
      ok: true,
      credential: toCredentialDto(row, provRows[0]),
    };
  });
}

export async function deleteCredential(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  credentialId: string,
): Promise<boolean> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(credentialId, 'credentialId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const deleted = await tx
      .delete(providerCredentials)
      .where(
        and(
          eq(providerCredentials.id, credentialId),
          eq(providerCredentials.projectId, projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
        ),
      )
      .returning({ id: providerCredentials.id, label: providerCredentials.label });

    const row = deleted[0];
    if (!row) return false;

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId,
      action: 'credential.deleted',
      resourceType: 'provider_credential',
      resourceId: credentialId,
      metadataJson: { label: row.label },
    });

    return true;
  });
}

export async function getCredentialFingerprintVersions(
  db: NovaDrizzleDb,
  actorUserId: string,
  credentialId: string,
): Promise<number[]> {
  assertValidUuid(credentialId, 'credentialId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select({ version: credentialFingerprints.fingerprintVersion })
      .from(credentialFingerprints)
      .where(
        and(
          eq(credentialFingerprints.credentialId, credentialId),
          eq(credentialFingerprints.ownerUserId, actorUserId),
        ),
      );
    return rows.map((r: { version: number }) => r.version);
  });
}

export async function insertMissingFingerprints(
  db: NovaDrizzleDb,
  actorUserId: string,
  input: {
    projectId: string;
    credentialId: string;
    fingerprintPairs: FingerprintPair[];
  },
): Promise<number> {
  assertValidUuid(input.projectId, 'projectId');
  assertValidUuid(input.credentialId, 'credentialId');
  if (input.fingerprintPairs.length === 0) return 0;

  return withTenantTx(db, actorUserId, async (tx) => {
    const credRows = await tx
      .select({ id: providerCredentials.id, providerId: providerCredentials.providerId })
      .from(providerCredentials)
      .where(
        and(
          eq(providerCredentials.id, input.credentialId),
          eq(providerCredentials.projectId, input.projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
        ),
      )
      .limit(1);

    const cred = credRows[0];
    if (!cred) return 0;

    let inserted = 0;
    for (const pair of input.fingerprintPairs) {
      const res = await tx
        .insert(credentialFingerprints)
        .values({
          projectId: input.projectId,
          ownerUserId: actorUserId,
          providerId: cred.providerId,
          credentialId: input.credentialId,
          fingerprintVersion: pair.fingerprintVersion,
          fingerprint: pair.fingerprint,
        })
        .onConflictDoNothing()
        .returning({ id: credentialFingerprints.id });

      if (res.length > 0) {
        inserted += 1;
      }
    }
    return inserted;
  });
}

export interface BulkUpdateCredentialsResult {
  updatedCount: number;
  updatedIds: string[];
  failedIds: string[];
}

export async function bulkUpdateCredentialsStatusForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  credentialIds: string[],
  status: 'active' | 'disabled',
): Promise<BulkUpdateCredentialsResult> {
  assertValidUuid(projectId, 'projectId');
  for (const cid of credentialIds) {
    assertValidUuid(cid, 'credentialId');
  }
  if (credentialIds.length === 0) {
    return { updatedCount: 0, updatedIds: [], failedIds: [] };
  }

  return withTenantTx(db, actorUserId, async (tx) => {
    const updated = await tx
      .update(providerCredentials)
      .set({
        status,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(providerCredentials.projectId, projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
          sql`${providerCredentials.id} = ANY(ARRAY[${sql.join(credentialIds.map((id) => sql`${id}::uuid`), sql`, `)}])`,
        ),
      )
      .returning({ id: providerCredentials.id, label: providerCredentials.label });

    const updatedIds = updated.map((r: { id: string }) => r.id);
    const updatedSet = new Set(updatedIds);
    const failedIds = credentialIds.filter((id) => !updatedSet.has(id));

    if (updatedIds.length > 0) {
      await tx.insert(auditLogs).values({
        actorUserId,
        projectId,
        action: 'credential.bulk_updated',
        resourceType: 'provider_credential',
        resourceId: null,
        metadataJson: {
          status,
          updatedIds,
          failedIds,
          count: updatedIds.length,
        },
      });
    }

    return {
      updatedCount: updatedIds.length,
      updatedIds,
      failedIds,
    };
  });
}
