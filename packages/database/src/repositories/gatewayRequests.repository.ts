import { and, desc, eq, sql } from 'drizzle-orm';
import { extractRows, type NovaDrizzleDb } from '../client.js';
import { assertValidUuid, withTenantTx } from '../rls.js';
import { gatewayRequests } from '../schema/gateway_requests.js';

export interface RecordGatewayRequestInput {
  requestId: string;
  projectId: string;
  keyId: string | null;
  providerSlug: string;
  requestedModel: string;
  resolvedModel: string;
  groupId: string | null;
  credentialId: string | null;
  status: 'success' | 'error';
  httpStatus: number;
  isStreaming: boolean;
  durationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  clientIpPrefix: string | null;
  retryCount?: number;
  failoverReason?: string | null;
  circuitBreakerStatus?: string | null;
  attemptedCredentials?: string[] | null;
}

export interface GatewayRequestDto {
  id: string;
  requestId: string;
  projectId: string;
  keyId: string | null;
  providerSlug: string;
  requestedModel: string;
  resolvedModel: string;
  groupId: string | null;
  credentialId: string | null;
  status: 'success' | 'error';
  httpStatus: number;
  isStreaming: boolean;
  durationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  clientIpPrefix: string | null;
  retryCount: number;
  failoverReason: string | null;
  circuitBreakerStatus: string | null;
  attemptedCredentials: string[] | null;
  createdAt: Date;
}

export interface ListGatewayRequestsInput {
  limit?: number;
  offset?: number;
  status?: 'success' | 'error';
  providerSlug?: string;
  model?: string;
}

export interface UsageSummaryDto {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  averageDurationMs: number;
  requestsByProvider: Record<string, number>;
  requestsByModel: Record<string, number>;
}

function toDto(row: typeof gatewayRequests.$inferSelect): GatewayRequestDto {
  return {
    id: row.id,
    requestId: row.requestId,
    projectId: row.projectId,
    keyId: row.keyId,
    providerSlug: row.providerSlug,
    requestedModel: row.requestedModel,
    resolvedModel: row.resolvedModel,
    groupId: row.groupId,
    credentialId: row.credentialId,
    status: row.status as 'success' | 'error',
    httpStatus: row.httpStatus,
    isStreaming: row.isStreaming,
    durationMs: row.durationMs,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    totalTokens: row.totalTokens,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    clientIpPrefix: row.clientIpPrefix,
    retryCount: row.retryCount ?? 0,
    failoverReason: row.failoverReason,
    circuitBreakerStatus: row.circuitBreakerStatus,
    attemptedCredentials: row.attemptedCredentials,
    createdAt: row.createdAt,
  };
}

/**
 * Gateway-only execution helper: writes request log using narrow SECURITY DEFINER routine
 */
export async function recordGatewayRequest(
  db: NovaDrizzleDb,
  input: RecordGatewayRequestInput,
): Promise<string> {
  assertValidUuid(input.projectId, 'projectId');
  if (input.keyId) assertValidUuid(input.keyId, 'keyId');
  if (input.groupId) assertValidUuid(input.groupId, 'groupId');
  if (input.credentialId) assertValidUuid(input.credentialId, 'credentialId');

  const attemptedParam =
    input.attemptedCredentials && input.attemptedCredentials.length > 0
      ? sql`ARRAY[${sql.join(
          input.attemptedCredentials.map((c) => sql`${c}::text`),
          sql`, `,
        )}]`
      : sql`NULL`;

  const res = await db.execute(sql`
    SELECT nova_gateway_record_request(
      ${input.requestId}::text,
      ${input.projectId}::uuid,
      ${input.keyId ?? null}::uuid,
      ${input.providerSlug}::text,
      ${input.requestedModel}::text,
      ${input.resolvedModel}::text,
      ${input.groupId ?? null}::uuid,
      ${input.credentialId ?? null}::uuid,
      ${input.status}::text,
      ${input.httpStatus}::integer,
      ${input.isStreaming}::boolean,
      ${input.durationMs}::integer,
      ${input.inputTokens ?? null}::integer,
      ${input.outputTokens ?? null}::integer,
      ${input.totalTokens ?? null}::integer,
      ${input.errorCode ?? null}::text,
      ${input.errorMessage ?? null}::text,
      ${input.clientIpPrefix ?? null}::text,
      ${input.retryCount ?? 0}::integer,
      ${input.failoverReason ?? null}::text,
      ${input.circuitBreakerStatus ?? null}::text,
      ${attemptedParam}
    ) AS id;
  `);

  const rows = extractRows<{ id: string }>(res);
  return rows[0]?.id ?? '';
}

/**
 * Tenant-scoped query for request history
 */
export async function listGatewayRequestsForProject(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  input: ListGatewayRequestsInput = {},
): Promise<{ requests: GatewayRequestDto[]; total: number }> {
  assertValidUuid(projectId, 'projectId');
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 100);
  const offset = Math.max(input.offset ?? 0, 0);

  return withTenantTx(db, actorUserId, async (tx) => {
    const conditions = [eq(gatewayRequests.projectId, projectId)];

    if (input.status) {
      conditions.push(eq(gatewayRequests.status, input.status));
    }
    if (input.providerSlug) {
      conditions.push(eq(gatewayRequests.providerSlug, input.providerSlug));
    }
    if (input.model) {
      conditions.push(eq(gatewayRequests.requestedModel, input.model));
    }

    const whereClause = and(...conditions);

    const [rows, countRes] = await Promise.all([
      tx
        .select()
        .from(gatewayRequests)
        .where(whereClause)
        .orderBy(desc(gatewayRequests.createdAt))
        .limit(limit)
        .offset(offset),
      tx
        .select({ count: sql<number>`count(*)::int` })
        .from(gatewayRequests)
        .where(whereClause),
    ]);

    const total = countRes[0]?.count ?? 0;
    return {
      requests: rows.map(toDto),
      total,
    };
  });
}

/**
 * Tenant-scoped query for a single request
 */
export async function getGatewayRequestById(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  requestId: string,
): Promise<GatewayRequestDto | null> {
  assertValidUuid(projectId, 'projectId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select()
      .from(gatewayRequests)
      .where(
        and(eq(gatewayRequests.projectId, projectId), eq(gatewayRequests.requestId, requestId)),
      )
      .limit(1);

    const row = rows[0];
    return row ? toDto(row) : null;
  });
}

/**
 * Tenant-scoped aggregated usage summary for dashboard metrics
 */
export async function getProjectUsageSummary(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
): Promise<UsageSummaryDto> {
  assertValidUuid(projectId, 'projectId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const [totalsRows, providerRows, modelRows] = await Promise.all([
      tx
        .select({
          totalRequests: sql<number>`count(*)::int`,
          successfulRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'success')::int`,
          failedRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'error')::int`,
          totalTokens: sql<number>`coalesce(sum(${gatewayRequests.totalTokens}), 0)::int`,
          inputTokens: sql<number>`coalesce(sum(${gatewayRequests.inputTokens}), 0)::int`,
          outputTokens: sql<number>`coalesce(sum(${gatewayRequests.outputTokens}), 0)::int`,
          averageDurationMs: sql<number>`coalesce(round(avg(${gatewayRequests.durationMs})), 0)::int`,
        })
        .from(gatewayRequests)
        .where(eq(gatewayRequests.projectId, projectId)),

      tx
        .select({
          providerSlug: gatewayRequests.providerSlug,
          count: sql<number>`count(*)::int`,
        })
        .from(gatewayRequests)
        .where(eq(gatewayRequests.projectId, projectId))
        .groupBy(gatewayRequests.providerSlug),

      tx
        .select({
          requestedModel: gatewayRequests.requestedModel,
          count: sql<number>`count(*)::int`,
        })
        .from(gatewayRequests)
        .where(eq(gatewayRequests.projectId, projectId))
        .groupBy(gatewayRequests.requestedModel),
    ]);

    const totals = totalsRows[0];
    const totalRequests = Number(totals?.totalRequests ?? 0);
    const successfulRequests = Number(totals?.successfulRequests ?? 0);
    const failedRequests = Number(totals?.failedRequests ?? 0);
    const totalTokens = Number(totals?.totalTokens ?? 0);
    const inputTokens = Number(totals?.inputTokens ?? 0);
    const outputTokens = Number(totals?.outputTokens ?? 0);
    const averageDurationMs = Number(totals?.averageDurationMs ?? 0);

    const requestsByProvider: Record<string, number> = {};
    for (const p of providerRows) {
      if (p.providerSlug) {
        requestsByProvider[p.providerSlug] = Number(p.count);
      }
    }

    const requestsByModel: Record<string, number> = {};
    for (const m of modelRows) {
      if (m.requestedModel) {
        requestsByModel[m.requestedModel] = Number(m.count);
      }
    }

    return {
      totalRequests,
      successfulRequests,
      failedRequests,
      totalTokens,
      inputTokens,
      outputTokens,
      averageDurationMs,
      requestsByProvider,
      requestsByModel,
    };
  });
}
