import { and, desc, eq } from 'drizzle-orm';
import type { NovaDrizzleDb } from '../client.js';
import { assertValidUuid, withTenantTx } from '../rls.js';
import { auditLogs } from '../schema/index.js';

export interface AuditLogDto {
  id: number;
  actorUserId: string | null;
  projectId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadataJson: Record<string, unknown>;
  createdAt: Date;
}

export async function listAuditLogsForActor(
  db: NovaDrizzleDb,
  actorUserId: string,
  limit = 50,
): Promise<AuditLogDto[]> {
  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select({
        id: auditLogs.id,
        actorUserId: auditLogs.actorUserId,
        projectId: auditLogs.projectId,
        action: auditLogs.action,
        resourceType: auditLogs.resourceType,
        resourceId: auditLogs.resourceId,
        metadataJson: auditLogs.metadataJson,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(eq(auditLogs.actorUserId, actorUserId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(Math.min(Math.max(1, limit), 100));

    return rows;
  });
}

export async function listAuditLogsForProject(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  limit = 50,
  offset = 0,
): Promise<AuditLogDto[]> {
  assertValidUuid(projectId, 'projectId');
  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select({
        id: auditLogs.id,
        actorUserId: auditLogs.actorUserId,
        projectId: auditLogs.projectId,
        action: auditLogs.action,
        resourceType: auditLogs.resourceType,
        resourceId: auditLogs.resourceId,
        metadataJson: auditLogs.metadataJson,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(and(eq(auditLogs.projectId, projectId), eq(auditLogs.actorUserId, actorUserId)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(Math.min(Math.max(1, limit), 100))
      .offset(Math.max(0, offset));

    return rows;
  });
}
