import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { extractRows, type NovaDrizzleDb } from '../client.js';
import { assertValidUuid, withTenantTx } from '../rls.js';
import { auditLogs, projectApiKeys, projects } from '../schema/index.js';

/**
 * Masked public DTO for NOVA Project API Keys.
 * Never includes `keyHash` or plaintext secret.
 */
export interface ProjectApiKeyDto {
  id: string;
  projectId: string;
  name: string;
  keyPrefix: string;
  keyLast4: string;
  maskedKey: string;
  status: string;
  rpmOverride: number | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
}

export interface CreateProjectKeyMaterial {
  name: string;
  keyPrefix: string;
  keyLast4: string;
  keyHash: string;
  rpmOverride?: number | null;
  expiresAt?: Date | null;
}

export interface GatewayProjectKeyLookupResult {
  keyId: string;
  projectId: string;
  keyStatus: string;
  keyExpiresAt: Date | null;
  revokedAt: Date | null;
  rpmOverride: number | null;
  projectStatus: string;
  projectRpmLimit: number;
  userStatus: string;
}

function toProjectKeyDto(row: typeof projectApiKeys.$inferSelect): ProjectApiKeyDto {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    keyPrefix: row.keyPrefix,
    keyLast4: row.keyLast4,
    maskedKey: `${row.keyPrefix}...${row.keyLast4}`,
    status: row.status,
    rpmOverride: row.rpmOverride,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  };
}

export async function listProjectKeysForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
): Promise<ProjectApiKeyDto[] | null> {
  assertValidUuid(projectId, 'projectId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const proj = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.ownerUserId, actorUserId)))
      .limit(1);

    if (!proj[0]) {
      return null;
    }

    const rows = await tx
      .select()
      .from(projectApiKeys)
      .where(
        and(eq(projectApiKeys.projectId, projectId), eq(projectApiKeys.ownerUserId, actorUserId)),
      )
      .orderBy(desc(projectApiKeys.createdAt));

    return rows.map(toProjectKeyDto);
  });
}

export async function createProjectKeyForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  material: CreateProjectKeyMaterial,
): Promise<{ ok: true; key: ProjectApiKeyDto } | { ok: false; reason: 'not_found' | 'archived' }> {
  assertValidUuid(projectId, 'projectId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const projRows = await tx
      .select({ id: projects.id, status: projects.status })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.ownerUserId, actorUserId)))
      .limit(1);

    const proj = projRows[0];
    if (!proj) {
      return { ok: false, reason: 'not_found' };
    }
    if (proj.status !== 'active') {
      return { ok: false, reason: 'archived' };
    }

    const inserted = await tx
      .insert(projectApiKeys)
      .values({
        projectId,
        ownerUserId: actorUserId,
        name: material.name.trim(),
        keyPrefix: material.keyPrefix,
        keyLast4: material.keyLast4,
        keyHash: material.keyHash,
        status: 'active',
        rpmOverride: material.rpmOverride ?? null,
        expiresAt: material.expiresAt ?? null,
      })
      .returning();

    const row = inserted[0];
    if (!row) {
      throw new Error('Failed to create project API key.');
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId,
      action: 'project_key.created',
      resourceType: 'project_api_key',
      resourceId: row.id,
      metadataJson: { name: row.name, keyPrefix: row.keyPrefix, keyLast4: row.keyLast4 },
    });

    return { ok: true, key: toProjectKeyDto(row) };
  });
}

export async function rotateProjectKeyForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  keyId: string,
  replacement: Omit<CreateProjectKeyMaterial, 'name'>,
): Promise<{
  ok: true;
  oldKeyHash: string;
  newKey: ProjectApiKeyDto;
} | { ok: false; reason: 'not_found' | 'already_revoked' | 'archived' }> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(keyId, 'keyId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const projRows = await tx
      .select({ id: projects.id, status: projects.status })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.ownerUserId, actorUserId)))
      .limit(1);

    const proj = projRows[0];
    if (!proj) {
      return { ok: false, reason: 'not_found' };
    }
    if (proj.status !== 'active') {
      return { ok: false, reason: 'archived' };
    }

    const existingRows = await tx
      .select()
      .from(projectApiKeys)
      .where(
        and(
          eq(projectApiKeys.id, keyId),
          eq(projectApiKeys.projectId, projectId),
          eq(projectApiKeys.ownerUserId, actorUserId),
        ),
      )
      .limit(1);

    const existing = existingRows[0];
    if (!existing) {
      return { ok: false, reason: 'not_found' };
    }
    if (existing.status !== 'active' || existing.revokedAt !== null) {
      return { ok: false, reason: 'already_revoked' };
    }

    const now = new Date();
    await tx
      .update(projectApiKeys)
      .set({ status: 'revoked', revokedAt: now })
      .where(
        and(
          eq(projectApiKeys.id, keyId),
          eq(projectApiKeys.projectId, projectId),
          eq(projectApiKeys.ownerUserId, actorUserId),
          isNull(projectApiKeys.revokedAt),
        ),
      );

    const inserted = await tx
      .insert(projectApiKeys)
      .values({
        projectId,
        ownerUserId: actorUserId,
        name: existing.name,
        keyPrefix: replacement.keyPrefix,
        keyLast4: replacement.keyLast4,
        keyHash: replacement.keyHash,
        status: 'active',
        rpmOverride: replacement.rpmOverride ?? existing.rpmOverride,
        expiresAt: replacement.expiresAt ?? existing.expiresAt,
      })
      .returning();

    const created = inserted[0];
    if (!created) {
      throw new Error('Failed to create replacement key during rotation.');
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId,
      action: 'project_key.rotated',
      resourceType: 'project_api_key',
      resourceId: created.id,
      metadataJson: { previousKeyId: existing.id, newKeyLast4: created.keyLast4 },
    });

    return {
      ok: true,
      oldKeyHash: existing.keyHash,
      newKey: toProjectKeyDto(created),
    };
  });
}

export async function revokeProjectKeyForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  keyId: string,
): Promise<{ revoked: boolean; keyHash: string | null }> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(keyId, 'keyId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const updated = await tx
      .update(projectApiKeys)
      .set({ status: 'revoked', revokedAt: new Date() })
      .where(
        and(
          eq(projectApiKeys.id, keyId),
          eq(projectApiKeys.projectId, projectId),
          eq(projectApiKeys.ownerUserId, actorUserId),
          isNull(projectApiKeys.revokedAt),
        ),
      )
      .returning({ id: projectApiKeys.id, keyHash: projectApiKeys.keyHash });

    const row = updated[0];
    if (!row) {
      return { revoked: false, keyHash: null };
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId,
      action: 'project_key.revoked',
      resourceType: 'project_api_key',
      resourceId: row.id,
    });

    return { revoked: true, keyHash: row.keyHash };
  });
}

export async function listProjectKeyHashesForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
): Promise<string[]> {
  assertValidUuid(projectId, 'projectId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select({ keyHash: projectApiKeys.keyHash })
      .from(projectApiKeys)
      .where(
        and(eq(projectApiKeys.projectId, projectId), eq(projectApiKeys.ownerUserId, actorUserId)),
      );
    return rows.map((r: { keyHash: string }) => r.keyHash);
  });
}

/**
 * Gateway-only lookup using narrow SECURITY DEFINER routine, independent of browser sessions.
 */
export async function lookupGatewayProjectKey(
  db: NovaDrizzleDb,
  keyHash: string,
): Promise<GatewayProjectKeyLookupResult | null> {
  const res = await db.execute(
    sql`SELECT * FROM nova_gateway_lookup_project_key(${keyHash}::text)`,
  );
  const rows = extractRows<{
    key_id: string;
    project_id: string;
    key_status: string;
    key_expires_at: string | Date | null;
    revoked_at: string | Date | null;
    rpm_override: number | null;
    project_status: string;
    project_rpm_limit: number;
    user_status: string;
  }>(res);

  const row = rows[0];
  if (!row) {
    return null;
  }

  return {
    keyId: row.key_id,
    projectId: row.project_id,
    keyStatus: row.key_status,
    keyExpiresAt:
      row.key_expires_at === null
        ? null
        : row.key_expires_at instanceof Date
          ? row.key_expires_at
          : new Date(row.key_expires_at),
    revokedAt:
      row.revoked_at === null
        ? null
        : row.revoked_at instanceof Date
          ? row.revoked_at
          : new Date(row.revoked_at),
    rpmOverride: row.rpm_override,
    projectStatus: row.project_status,
    projectRpmLimit: row.project_rpm_limit,
    userStatus: row.user_status,
  };
}

export async function touchGatewayProjectKey(db: NovaDrizzleDb, keyId: string): Promise<void> {
  assertValidUuid(keyId, 'keyId');
  await db.execute(sql`SELECT nova_gateway_touch_project_key(${keyId}::uuid)`);
}
