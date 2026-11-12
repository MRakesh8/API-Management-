import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { NovaDrizzleDb } from '../client.js';
import { assertValidUuid, withTenantTx } from '../rls.js';
import { auditLogs, projects } from '../schema/index.js';

export interface ProjectDto {
  id: string;
  name: string;
  slug: string;
  description: string;
  status: string;
  rpmLimit: number;
  monthlyRequestLimit: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateProjectInput {
  name: string;
  description?: string;
  rpmLimit?: number;
  monthlyRequestLimit?: number | null;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string;
  status?: 'active' | 'archived';
  rpmLimit?: number;
  monthlyRequestLimit?: number | null;
}

function toProjectDto(row: typeof projects.$inferSelect): ProjectDto {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    status: row.status,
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
      metadataJson: { name: row.name, slug: row.slug },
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
    const patch: Partial<typeof projects.$inferInsert> = {
      updatedAt: new Date(),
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
      metadataJson: { status: row.status, rpmLimit: row.rpmLimit },
    });

    return toProjectDto(row);
  });
}
