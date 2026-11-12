import { and, desc, eq } from 'drizzle-orm';
import type { NovaDrizzleDb } from '../client.js';
import { assertValidUuid, withTenantTx } from '../rls.js';
import {
  apiGroups,
  auditLogs,
  groupCredentials,
  projects,
  providerCredentials,
  providers,
  type ApiGroupRow,
  type GroupCredentialRow,
  type ProviderCredentialRow,
} from '../schema/index.js';

type GroupAssignmentJoinRow = {
  assignment: GroupCredentialRow;
  cred: ProviderCredentialRow;
  providerSlug: string;
  providerDisplayName: string;
};

export type GroupComposition = 'empty' | 'same_provider' | 'mixed_provider';

export interface AssignedCredentialDto {
  assignmentId: string;
  credentialId: string;
  label: string;
  keyMask: string;
  providerId: string;
  providerSlug: string;
  providerDisplayName: string;
  isEnabled: boolean;
  weight: number;
  status: 'active' | 'disabled';
  validationStatus: 'untested' | 'valid' | 'invalid' | 'error';
}

export interface ApiGroupDto {
  id: string;
  projectId: string;
  name: string;
  description: string;
  isEnabled: boolean;
  priorityTier: number;
  weight: number;
  routingMode: string;
  composition: GroupComposition;
  credentialCount: number;
  assignedCredentials: AssignedCredentialDto[];
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateApiGroupInput {
  name: string;
  description?: string;
  isEnabled?: boolean;
  priorityTier?: number;
  weight?: number;
  routingMode?: string;
}

export interface UpdateApiGroupInput {
  name?: string;
  description?: string;
  isEnabled?: boolean;
  priorityTier?: number;
  weight?: number;
}

export interface AssignCredentialInput {
  credentialId: string;
  isEnabled?: boolean;
  weight?: number;
}

export interface UpdateAssignmentInput {
  isEnabled?: boolean;
  weight?: number;
}

export class DuplicateGroupNameError extends Error {
  readonly code = 'DUPLICATE_GROUP_NAME';
  constructor(message = 'An API group with this name already exists in this project.') {
    super(message);
    this.name = 'DuplicateGroupNameError';
  }
}

export class DuplicateGroupAssignmentError extends Error {
  readonly code = 'DUPLICATE_GROUP_ASSIGNMENT';
  constructor(message = 'This credential is already assigned to this API group.') {
    super(message);
    this.name = 'DuplicateGroupAssignmentError';
  }
}

function computeComposition(credentials: AssignedCredentialDto[]): GroupComposition {
  if (credentials.length === 0) return 'empty';
  const firstProviderId = credentials[0]!.providerId;
  const isSame = credentials.every((c) => c.providerId === firstProviderId);
  return isSame ? 'same_provider' : 'mixed_provider';
}

export async function listGroupsForProject(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
): Promise<ApiGroupDto[]> {
  assertValidUuid(projectId, 'projectId');

  return withTenantTx(db, actorUserId, async (tx) => {
    // 1. Fetch groups
    const groupRows = await tx
      .select()
      .from(apiGroups)
      .where(and(eq(apiGroups.projectId, projectId), eq(apiGroups.ownerUserId, actorUserId)))
      .orderBy(desc(apiGroups.createdAt));

    if (groupRows.length === 0) return [];

    // 2. Fetch all assignments with credential & provider details for this project
    const assignmentRows = await tx
      .select({
        assignment: groupCredentials,
        cred: providerCredentials,
        providerSlug: providers.slug,
        providerDisplayName: providers.displayName,
      })
      .from(groupCredentials)
      .innerJoin(providerCredentials, eq(providerCredentials.id, groupCredentials.credentialId))
      .innerJoin(providers, eq(providers.id, providerCredentials.providerId))
      .where(
        and(
          eq(groupCredentials.projectId, projectId),
          eq(groupCredentials.ownerUserId, actorUserId),
        ),
      );

    // Group assignments by groupId
    const assignmentsByGroupId = new Map<string, AssignedCredentialDto[]>();
    for (const r of assignmentRows) {
      const gId = r.assignment.groupId;
      if (!assignmentsByGroupId.has(gId)) {
        assignmentsByGroupId.set(gId, []);
      }
      assignmentsByGroupId.get(gId)!.push({
        assignmentId: r.assignment.id,
        credentialId: r.cred.id,
        label: r.cred.label,
        keyMask: r.cred.keyMask,
        providerId: r.cred.providerId,
        providerSlug: r.providerSlug,
        providerDisplayName: r.providerDisplayName,
        isEnabled: r.assignment.isEnabled,
        weight: r.assignment.weight,
        status: r.cred.status as 'active' | 'disabled',
        validationStatus: r.cred.validationStatus as 'untested' | 'valid' | 'invalid' | 'error',
      });
    }

    return (groupRows as ApiGroupRow[]).map((g) => {
      const assigned = assignmentsByGroupId.get(g.id) ?? [];
      return {
        id: g.id,
        projectId: g.projectId,
        name: g.name,
        description: g.description,
        isEnabled: g.isEnabled,
        priorityTier: g.priorityTier,
        weight: g.weight,
        routingMode: g.routingMode,
        composition: computeComposition(assigned),
        credentialCount: assigned.length,
        assignedCredentials: assigned,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      };
    });
  });
}

export async function getGroupById(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  groupId: string,
): Promise<ApiGroupDto | null> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(groupId, 'groupId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const groupRows = await tx
      .select()
      .from(apiGroups)
      .where(
        and(
          eq(apiGroups.id, groupId),
          eq(apiGroups.projectId, projectId),
          eq(apiGroups.ownerUserId, actorUserId),
        ),
      )
      .limit(1);

    const g = groupRows[0];
    if (!g) return null;

    const assignmentRows = await tx
      .select({
        assignment: groupCredentials,
        cred: providerCredentials,
        providerSlug: providers.slug,
        providerDisplayName: providers.displayName,
      })
      .from(groupCredentials)
      .innerJoin(providerCredentials, eq(providerCredentials.id, groupCredentials.credentialId))
      .innerJoin(providers, eq(providers.id, providerCredentials.providerId))
      .where(
        and(
          eq(groupCredentials.groupId, groupId),
          eq(groupCredentials.projectId, projectId),
          eq(groupCredentials.ownerUserId, actorUserId),
        ),
      );

    const assigned: AssignedCredentialDto[] = (assignmentRows as GroupAssignmentJoinRow[]).map((r) => ({
      assignmentId: r.assignment.id,
      credentialId: r.cred.id,
      label: r.cred.label,
      keyMask: r.cred.keyMask,
      providerId: r.cred.providerId,
      providerSlug: r.providerSlug,
      providerDisplayName: r.providerDisplayName,
      isEnabled: r.assignment.isEnabled,
      weight: r.assignment.weight,
      status: r.cred.status as 'active' | 'disabled',
      validationStatus: r.cred.validationStatus as 'untested' | 'valid' | 'invalid' | 'error',
    }));

    return {
      id: g.id,
      projectId: g.projectId,
      name: g.name,
      description: g.description,
      isEnabled: g.isEnabled,
      priorityTier: g.priorityTier,
      weight: g.weight,
      routingMode: g.routingMode,
      composition: computeComposition(assigned),
      credentialCount: assigned.length,
      assignedCredentials: assigned,
      createdAt: g.createdAt,
      updatedAt: g.updatedAt,
    };
  });
}

export async function createGroup(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  input: CreateApiGroupInput,
): Promise<ApiGroupDto> {
  assertValidUuid(projectId, 'projectId');

  return withTenantTx(db, actorUserId, async (tx) => {
    // 1. Verify project exists & active
    const projRows = await tx
      .select({ id: projects.id, status: projects.status })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.ownerUserId, actorUserId)))
      .limit(1);

    const proj = projRows[0];
    if (!proj) throw new Error('Project not found.');
    if (proj.status !== 'active') throw new Error('Project is not active.');

    try {
      const inserted = await tx
        .insert(apiGroups)
        .values({
          projectId,
          ownerUserId: actorUserId,
          name: input.name.trim(),
          description: (input.description ?? '').trim(),
          isEnabled: input.isEnabled ?? true,
          priorityTier: input.priorityTier ?? 1,
          weight: input.weight ?? 100,
          routingMode: input.routingMode ?? 'hybrid',
        })
        .returning();

      const g = inserted[0];
      if (!g) throw new Error('Failed to create API group.');

      await tx.insert(auditLogs).values({
        actorUserId,
        projectId,
        action: 'group.created',
        resourceType: 'api_group',
        resourceId: g.id,
        metadataJson: { name: g.name },
      });

      return {
        id: g.id,
        projectId: g.projectId,
        name: g.name,
        description: g.description,
        isEnabled: g.isEnabled,
        priorityTier: g.priorityTier,
        weight: g.weight,
        routingMode: g.routingMode,
        composition: 'empty',
        credentialCount: 0,
        assignedCredentials: [],
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      };
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && 'code' in err && (err as { code: string }).code === '23505') {
        throw new DuplicateGroupNameError();
      }
      throw err;
    }
  });
}

export async function updateGroup(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  groupId: string,
  input: UpdateApiGroupInput,
): Promise<ApiGroupDto | null> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(groupId, 'groupId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const patch: Partial<typeof apiGroups.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.description !== undefined) patch.description = input.description.trim();
    if (input.isEnabled !== undefined) patch.isEnabled = input.isEnabled;
    if (input.priorityTier !== undefined) patch.priorityTier = input.priorityTier;
    if (input.weight !== undefined) patch.weight = input.weight;

    try {
      const updated = await tx
        .update(apiGroups)
        .set(patch)
        .where(
          and(
            eq(apiGroups.id, groupId),
            eq(apiGroups.projectId, projectId),
            eq(apiGroups.ownerUserId, actorUserId),
          ),
        )
        .returning();

      const g = updated[0];
      if (!g) return null;

      await tx.insert(auditLogs).values({
        actorUserId,
        projectId,
        action: 'group.updated',
        resourceType: 'api_group',
        resourceId: groupId,
        metadataJson: { name: g.name },
      });

      // Fetch assignments to compute composition
      const assignmentRows = await tx
        .select({
          assignment: groupCredentials,
          cred: providerCredentials,
          providerSlug: providers.slug,
          providerDisplayName: providers.displayName,
        })
        .from(groupCredentials)
        .innerJoin(providerCredentials, eq(providerCredentials.id, groupCredentials.credentialId))
        .innerJoin(providers, eq(providers.id, providerCredentials.providerId))
        .where(
          and(
            eq(groupCredentials.groupId, groupId),
            eq(groupCredentials.projectId, projectId),
            eq(groupCredentials.ownerUserId, actorUserId),
          ),
        );

      const assigned: AssignedCredentialDto[] = (assignmentRows as GroupAssignmentJoinRow[]).map((r) => ({
        assignmentId: r.assignment.id,
        credentialId: r.cred.id,
        label: r.cred.label,
        keyMask: r.cred.keyMask,
        providerId: r.cred.providerId,
        providerSlug: r.providerSlug,
        providerDisplayName: r.providerDisplayName,
        isEnabled: r.assignment.isEnabled,
        weight: r.assignment.weight,
        status: r.cred.status as 'active' | 'disabled',
        validationStatus: r.cred.validationStatus as 'untested' | 'valid' | 'invalid' | 'error',
      }));

      return {
        id: g.id,
        projectId: g.projectId,
        name: g.name,
        description: g.description,
        isEnabled: g.isEnabled,
        priorityTier: g.priorityTier,
        weight: g.weight,
        routingMode: g.routingMode,
        composition: computeComposition(assigned),
        credentialCount: assigned.length,
        assignedCredentials: assigned,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      };
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && 'code' in err && (err as { code: string }).code === '23505') {
        throw new DuplicateGroupNameError();
      }
      throw err;
    }
  });
}

export async function deleteGroup(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  groupId: string,
): Promise<boolean> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(groupId, 'groupId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const deleted = await tx
      .delete(apiGroups)
      .where(
        and(
          eq(apiGroups.id, groupId),
          eq(apiGroups.projectId, projectId),
          eq(apiGroups.ownerUserId, actorUserId),
        ),
      )
      .returning({ id: apiGroups.id, name: apiGroups.name });

    const row = deleted[0];
    if (!row) return false;

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId,
      action: 'group.deleted',
      resourceType: 'api_group',
      resourceId: groupId,
      metadataJson: { name: row.name },
    });

    return true;
  });
}

export async function assignCredentialToGroup(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  groupId: string,
  input: AssignCredentialInput,
): Promise<AssignedCredentialDto> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(groupId, 'groupId');
  assertValidUuid(input.credentialId, 'credentialId');

  return withTenantTx(db, actorUserId, async (tx) => {
    // 1. Verify group exists in project
    const groupRows = await tx
      .select({ id: apiGroups.id })
      .from(apiGroups)
      .where(
        and(
          eq(apiGroups.id, groupId),
          eq(apiGroups.projectId, projectId),
          eq(apiGroups.ownerUserId, actorUserId),
        ),
      )
      .limit(1);
    if (!groupRows[0]) throw new Error('API group not found.');

    // 2. Verify credential exists in same project & owner
    const credRows = await tx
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
          eq(providerCredentials.projectId, projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
        ),
      )
      .limit(1);

    const cred = credRows[0];
    if (!cred) throw new Error('Provider credential not found in this project.');

    try {
      const inserted = await tx
        .insert(groupCredentials)
        .values({
          projectId,
          ownerUserId: actorUserId,
          groupId,
          credentialId: input.credentialId,
          isEnabled: input.isEnabled ?? true,
          weight: input.weight ?? 100,
        })
        .returning();

      const row = inserted[0];
      if (!row) throw new Error('Failed to assign credential to group.');

      await tx.insert(auditLogs).values({
        actorUserId,
        projectId,
        action: 'group.credential_assigned',
        resourceType: 'group_credential',
        resourceId: row.id,
        metadataJson: {
          groupId,
          credentialId: input.credentialId,
          providerSlug: cred.providerSlug,
        },
      });

      return {
        assignmentId: row.id,
        credentialId: cred.cred.id,
        label: cred.cred.label,
        keyMask: cred.cred.keyMask,
        providerId: cred.cred.providerId,
        providerSlug: cred.providerSlug,
        providerDisplayName: cred.providerDisplayName,
        isEnabled: row.isEnabled,
        weight: row.weight,
        status: cred.cred.status as 'active' | 'disabled',
        validationStatus: cred.cred.validationStatus as 'untested' | 'valid' | 'invalid' | 'error',
      };
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && 'code' in err && (err as { code: string }).code === '23505') {
        throw new DuplicateGroupAssignmentError();
      }
      throw err;
    }
  });
}

export async function updateGroupCredentialAssignment(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  groupId: string,
  credentialId: string,
  input: UpdateAssignmentInput,
): Promise<AssignedCredentialDto | null> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(groupId, 'groupId');
  assertValidUuid(credentialId, 'credentialId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const patch: Partial<typeof groupCredentials.$inferInsert> = {};
    if (input.isEnabled !== undefined) patch.isEnabled = input.isEnabled;
    if (input.weight !== undefined) patch.weight = input.weight;

    const updated = await tx
      .update(groupCredentials)
      .set(patch)
      .where(
        and(
          eq(groupCredentials.groupId, groupId),
          eq(groupCredentials.credentialId, credentialId),
          eq(groupCredentials.projectId, projectId),
          eq(groupCredentials.ownerUserId, actorUserId),
        ),
      )
      .returning();

    const row = updated[0];
    if (!row) return null;

    const credRows = await tx
      .select({
        cred: providerCredentials,
        providerSlug: providers.slug,
        providerDisplayName: providers.displayName,
      })
      .from(providerCredentials)
      .innerJoin(providers, eq(providers.id, providerCredentials.providerId))
      .where(eq(providerCredentials.id, credentialId))
      .limit(1);

    const cred = credRows[0];
    if (!cred) return null;

    return {
      assignmentId: row.id,
      credentialId: cred.cred.id,
      label: cred.cred.label,
      keyMask: cred.cred.keyMask,
      providerId: cred.cred.providerId,
      providerSlug: cred.providerSlug,
      providerDisplayName: cred.providerDisplayName,
      isEnabled: row.isEnabled,
      weight: row.weight,
      status: cred.cred.status as 'active' | 'disabled',
      validationStatus: cred.cred.validationStatus as 'untested' | 'valid' | 'invalid' | 'error',
    };
  });
}

export async function unassignCredentialFromGroup(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  groupId: string,
  credentialId: string,
): Promise<boolean> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(groupId, 'groupId');
  assertValidUuid(credentialId, 'credentialId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const deleted = await tx
      .delete(groupCredentials)
      .where(
        and(
          eq(groupCredentials.groupId, groupId),
          eq(groupCredentials.credentialId, credentialId),
          eq(groupCredentials.projectId, projectId),
          eq(groupCredentials.ownerUserId, actorUserId),
        ),
      )
      .returning({ id: groupCredentials.id });

    const row = deleted[0];
    if (!row) return false;

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId,
      action: 'group.credential_unassigned',
      resourceType: 'group_credential',
      resourceId: row.id,
      metadataJson: { groupId, credentialId },
    });

    return true;
  });
}
