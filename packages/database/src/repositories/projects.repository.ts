import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { NovaDrizzleDb } from '../client.js';
import { assertValidUuid, withTenantTx } from '../rls.js';
import { apiGroups, auditLogs, projectApiKeys, projects } from '../schema/index.js';

export interface ProjectDto {
  id: string;
  name: string;
  slug: string;
  description: string;
  status: string;
  projectType: string;
  websiteUrl: string | null;
  rpmLimit: number;
  monthlyRequestLimit: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateProjectInput {
  name: string;
  description?: string;
  projectType?: string;
  websiteUrl?: string | null;
  rpmLimit?: number;
  monthlyRequestLimit?: number | null;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string;
  projectType?: string;
  websiteUrl?: string | null;
  status?: 'active' | 'archived';
  rpmLimit?: number;
  monthlyRequestLimit?: number | null;
}

function toProjectDto(row: typeof projects.$inferSelect): ProjectDto {
  const settings = (row.settingsJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    status: row.status,
    projectType:
      typeof settings.projectType === 'string' && settings.projectType.trim()
        ? settings.projectType.trim()
        : 'Custom',
    websiteUrl:
      typeof settings.websiteUrl === 'string' && settings.websiteUrl.trim()
        ? settings.websiteUrl.trim()
        : null,
    rpmLimit: row.rpmLimit,
    monthlyRequestLimit: row.monthlyRequestLimit,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function buildSlug(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const safeBase = base.length >= 2 ? base : 'nova-project';
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${safeBase}-${suffix}`;
}

export async function listProjectsForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
): Promise<ProjectDto[]> {
  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select()
      .from(projects)
      .where(eq(projects.ownerUserId, actorUserId))
      .orderBy(desc(projects.createdAt));

    return rows.map(toProjectDto);
  });
}

export async function getProjectForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
): Promise<ProjectDto | null> {
  assertValidUuid(projectId, 'projectId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.ownerUserId, actorUserId)))
      .limit(1);

    const row = rows[0];
    return row ? toProjectDto(row) : null;
  });
}

export async function createProjectForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
  input: CreateProjectInput,
): Promise<ProjectDto> {
  return withTenantTx(db, actorUserId, async (tx) => {
    const slug = buildSlug(input.name);
    const settingsJson: Record<string, unknown> = {
      projectType: input.projectType?.trim() || 'Custom',
      ...(input.websiteUrl && input.websiteUrl.trim() ? { websiteUrl: input.websiteUrl.trim() } : {}),
    };

    const inserted = await tx
      .insert(projects)
      .values({
        ownerUserId: actorUserId,
        name: input.name.trim(),
        slug,
        description: (input.description ?? '').trim(),
        status: 'active',
        rpmLimit: input.rpmLimit ?? 60,
        monthlyRequestLimit: input.monthlyRequestLimit ?? null,
        settingsJson,
      })
      .returning();

    const row = inserted[0];
    if (!row) {
      throw new Error('Failed to create project.');
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId: row.id,
      action: 'project.created',
      resourceType: 'project',
      resourceId: row.id,
      metadataJson: { name: row.name, slug: row.slug, projectType: settingsJson.projectType },
    });

    return toProjectDto(row);
  });
}

export async function updateProjectForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  input: UpdateProjectInput,
): Promise<ProjectDto | null> {
  assertValidUuid(projectId, 'projectId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const currentRows = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.ownerUserId, actorUserId)))
      .limit(1);

    const currentRow = currentRows[0];
    if (!currentRow) {
      return null;
    }

    const currentSettings = ((currentRow.settingsJson ?? {}) as Record<string, unknown>);
    const updatedSettings: Record<string, unknown> = { ...currentSettings };

    if (input.projectType !== undefined) {
      updatedSettings.projectType = input.projectType.trim() || 'Custom';
    }
    if (input.websiteUrl !== undefined) {
      if (input.websiteUrl && input.websiteUrl.trim()) {
        updatedSettings.websiteUrl = input.websiteUrl.trim();
      } else {
        delete updatedSettings.websiteUrl;
      }
    }

    const patch: Partial<typeof projects.$inferInsert> = {
      updatedAt: new Date(),
      settingsJson: updatedSettings,
    };
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.description !== undefined) patch.description = input.description.trim();
    if (input.status !== undefined) patch.status = input.status;
    if (input.rpmLimit !== undefined) patch.rpmLimit = input.rpmLimit;
    if (input.monthlyRequestLimit !== undefined) {
      patch.monthlyRequestLimit = input.monthlyRequestLimit;
    }

    const updated = await tx
      .update(projects)
      .set(patch)
      .where(and(eq(projects.id, projectId), eq(projects.ownerUserId, actorUserId)))
      .returning();

    const row = updated[0];
    if (!row) {
      return null;
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId: row.id,
      action: input.status === 'archived' ? 'project.archived' : 'project.updated',
      resourceType: 'project',
      resourceId: row.id,
      metadataJson: { name: row.name, status: row.status, projectType: updatedSettings.projectType },
    });

    return toProjectDto(row);
  });
}

export interface DeleteProjectResult {
  deletedProject: ProjectDto;
  revokedKeyHashes: string[];
}

export async function deleteProjectForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
): Promise<DeleteProjectResult | null> {
  assertValidUuid(projectId, 'projectId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const projRows = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.ownerUserId, actorUserId)))
      .limit(1);

    const proj = projRows[0];
    if (!proj) return null;

    const keyRows = await tx
      .select({ keyHash: projectApiKeys.keyHash })
      .from(projectApiKeys)
      .where(and(eq(projectApiKeys.projectId, projectId), eq(projectApiKeys.ownerUserId, actorUserId)));

    const revokedKeyHashes = keyRows.map((k: { keyHash: string }) => k.keyHash);

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId,
      action: 'project.deleted',
      resourceType: 'project',
      resourceId: projectId,
      metadataJson: {
        name: proj.name,
        slug: proj.slug,
        revokedKeyCount: revokedKeyHashes.length,
      },
    });

    await tx
      .delete(projects)
      .where(and(eq(projects.id, projectId), eq(projects.ownerUserId, actorUserId)));

    return {
      deletedProject: toProjectDto(proj),
      revokedKeyHashes,
    };
  });
}

export interface CloneProjectInput {
  newName: string;
}

export async function cloneProjectForOwner(
  db: NovaDrizzleDb,
  actorUserId: string,
  sourceProjectId: string,
  input: CloneProjectInput,
): Promise<ProjectDto> {
  assertValidUuid(sourceProjectId, 'sourceProjectId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const sourceRows = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.id, sourceProjectId), eq(projects.ownerUserId, actorUserId)))
      .limit(1);

    const source = sourceRows[0];
    if (!source) {
      throw new Error('Source project not found.');
    }

    const newSlug = buildSlug(input.newName);
    const newProjRows = await tx
      .insert(projects)
      .values({
        ownerUserId: actorUserId,
        name: input.newName.trim(),
        slug: newSlug,
        description: source.description,
        status: 'active',
        rpmLimit: source.rpmLimit,
        monthlyRequestLimit: source.monthlyRequestLimit,
        settingsJson: source.settingsJson ?? {},
      })
      .returning();

    const newProj = newProjRows[0];
    if (!newProj) {
      throw new Error('Failed to create cloned project.');
    }

    const sourceGroups = await tx
      .select()
      .from(apiGroups)
      .where(and(eq(apiGroups.projectId, sourceProjectId), eq(apiGroups.ownerUserId, actorUserId)));

    if (sourceGroups.length > 0) {
      await tx.insert(apiGroups).values(
        sourceGroups.map((g: typeof apiGroups.$inferSelect) => ({
          projectId: newProj.id,
          ownerUserId: actorUserId,
          name: g.name,
          description: g.description,
          isEnabled: g.isEnabled,
          priorityTier: g.priorityTier,
          weight: g.weight,
          routingMode: g.routingMode,
          routingStrategy: g.routingStrategy,
          failoverEnabled: g.failoverEnabled,
          maxFailoverAttempts: g.maxFailoverAttempts,
          circuitBreakerEnabled: g.circuitBreakerEnabled,
        })),
      );
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId: newProj.id,
      action: 'project.cloned',
      resourceType: 'project',
      resourceId: newProj.id,
      metadataJson: {
        sourceProjectId,
        sourceProjectName: source.name,
        clonedGroupsCount: sourceGroups.length,
      },
    });

    return toProjectDto(newProj);
  });
}
