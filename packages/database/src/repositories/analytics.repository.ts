import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import type { NovaDrizzleDb } from '../client.js';
import { assertValidUuid, withTenantTx } from '../rls.js';
import { apiGroups } from '../schema/api_groups.js';
import { gatewayRequests } from '../schema/gateway_requests.js';
import { projects } from '../schema/projects.js';

export interface AnalyticsFilter {
  projectId?: string; // Optional: specific project UUID, or undefined / 'all' for all tenant projects
  timeRange?: '24h' | '7d' | '30d' | 'custom';
  from?: Date;
  to?: Date;
  providerSlug?: string;
  model?: string;
  groupId?: string;
  status?: 'all' | 'success' | 'error';
}

export interface LatencyAnalyticsDto {
  averageMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  minMs: number;
  maxMs: number;
}

export interface AnalyticsOverviewDto {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  successRate: number; // 0 - 100
  errorRate: number; // 0 - 100
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  requestsWithTokenData: number;
  requestsMissingTokenData: number;
  hasTokenData: boolean;
  latency: LatencyAnalyticsDto;
}

export interface AnalyticsTrendPoint {
  timestamp: string; // ISO string bucket
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  averageLatencyMs: number;
}

export interface ProviderAnalyticsItem {
  providerSlug: string;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  successRate: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  averageLatencyMs: number;
  p95LatencyMs: number;
}

export interface ModelAnalyticsItem {
  model: string;
  providerSlug: string;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  successRate: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  averageLatencyMs: number;
  p95LatencyMs: number;
}

export interface ApiGroupAnalyticsItem {
  groupId: string | null;
  groupName: string;
  gatewayRequests: number;
  totalAttempts: number;
  failoverAttempts: number;
  successfulRequests: number;
  failedRequests: number;
  successRate: number;
  totalTokens: number;
  averageLatencyMs: number;
  p95LatencyMs: number;
}

export interface ExportAnalyticsRow {
  requestId: string;
  createdAt: Date;
  projectName: string;
  providerSlug: string;
  requestedModel: string;
  resolvedModel: string;
  groupName: string;
  status: string;
  httpStatus: number;
  isStreaming: boolean;
  durationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  retryCount: number;
  failoverReason: string | null;
  errorCode: string | null;
}

interface TrendQueryRow {
  bucket: string;
  totalRequests: number | string;
  successfulRequests: number | string;
  failedRequests: number | string;
  inputTokens: number | string;
  outputTokens: number | string;
  totalTokens: number | string;
  averageLatencyMs: number | string;
}

interface ProviderQueryRow {
  providerSlug: string;
  totalRequests: number | string;
  successfulRequests: number | string;
  failedRequests: number | string;
  inputTokens: number | string;
  outputTokens: number | string;
  totalTokens: number | string;
  averageLatencyMs: number | string;
  p95LatencyMs: number | string;
}

interface ModelQueryRow {
  model: string;
  providerSlug: string;
  totalRequests: number | string;
  successfulRequests: number | string;
  failedRequests: number | string;
  inputTokens: number | string;
  outputTokens: number | string;
  totalTokens: number | string;
  averageLatencyMs: number | string;
  p95LatencyMs: number | string;
}

interface GroupQueryRow {
  groupId: string | null;
  groupName: string;
  gatewayRequests: number | string;
  totalAttempts: number | string;
  failoverAttempts: number | string;
  successfulRequests: number | string;
  failedRequests: number | string;
  totalTokens: number | string;
  averageLatencyMs: number | string;
  p95LatencyMs: number | string;
}

interface ExportQueryRow {
  requestId: string;
  createdAt: Date | string;
  projectName: string;
  providerSlug: string;
  requestedModel: string;
  resolvedModel: string;
  groupName: string;
  status: string;
  httpStatus: number | string;
  isStreaming: boolean;
  durationMs: number | string;
  inputTokens: number | string | null;
  outputTokens: number | string | null;
  totalTokens: number | string | null;
  retryCount: number | string;
  failoverReason: string | null;
  errorCode: string | null;
}

export function resolveTimeBounds(filter: AnalyticsFilter): { fromDate: Date; toDate: Date; bucketInterval: 'hour' | 'day' } {
  const now = new Date();
  let toDate = filter.to ? new Date(filter.to) : now;
  if (isNaN(toDate.getTime())) toDate = now;

  let fromDate: Date;
  let bucketInterval: 'hour' | 'day' = 'hour';

  if (filter.timeRange === '7d') {
    fromDate = new Date(toDate.getTime() - 7 * 24 * 60 * 60 * 1000);
    bucketInterval = 'day';
  } else if (filter.timeRange === '30d') {
    fromDate = new Date(toDate.getTime() - 30 * 24 * 60 * 60 * 1000);
    bucketInterval = 'day';
  } else if (filter.timeRange === 'custom') {
    fromDate = filter.from ? new Date(filter.from) : new Date(toDate.getTime() - 24 * 60 * 60 * 1000);
    if (isNaN(fromDate.getTime())) fromDate = new Date(toDate.getTime() - 24 * 60 * 60 * 1000);
    const durationHours = (toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60);
    bucketInterval = durationHours <= 48 ? 'hour' : 'day';
  } else {
    // Default 24h
    fromDate = new Date(toDate.getTime() - 24 * 60 * 60 * 1000);
    bucketInterval = 'hour';
  }

  return { fromDate, toDate, bucketInterval };
}

/**
 * Builds SQL where conditions for tenant-scoped analytics queries.
 */
function buildAnalyticsConditions(actorUserId: string, filter: AnalyticsFilter) {
  const { fromDate, toDate, bucketInterval } = resolveTimeBounds(filter);

  const conditions = [
    gte(gatewayRequests.createdAt, fromDate),
    lte(gatewayRequests.createdAt, toDate),
  ];

  if (filter.projectId && filter.projectId !== 'all') {
    assertValidUuid(filter.projectId, 'projectId');
    conditions.push(eq(gatewayRequests.projectId, filter.projectId));
  }

  if (filter.providerSlug && filter.providerSlug !== 'all') {
    conditions.push(eq(gatewayRequests.providerSlug, filter.providerSlug.trim()));
  }

  if (filter.model && filter.model.trim()) {
    conditions.push(eq(gatewayRequests.requestedModel, filter.model.trim()));
  }

  if (filter.groupId && filter.groupId !== 'all') {
    assertValidUuid(filter.groupId, 'groupId');
    conditions.push(eq(gatewayRequests.groupId, filter.groupId));
  }

  if (filter.status && filter.status !== 'all') {
    conditions.push(eq(gatewayRequests.status, filter.status));
  }

  return { conditions, fromDate, toDate, bucketInterval };
}

/**
 * Tenant-scoped query for high-level Usage Overview & KPI metrics.
 */
export async function getAnalyticsOverview(
  db: NovaDrizzleDb,
  actorUserId: string,
  filter: AnalyticsFilter = {},
): Promise<AnalyticsOverviewDto> {
  assertValidUuid(actorUserId, 'actorUserId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const { conditions } = buildAnalyticsConditions(actorUserId, filter);
    const whereClause = and(...conditions);

    const rows = await tx
      .select({
        totalRequests: sql<number>`count(*)::int`,
        successfulRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'success')::int`,
        failedRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'error')::int`,
        totalTokens: sql<number>`coalesce(sum(${gatewayRequests.totalTokens}), 0)::int`,
        inputTokens: sql<number>`coalesce(sum(${gatewayRequests.inputTokens}), 0)::int`,
        outputTokens: sql<number>`coalesce(sum(${gatewayRequests.outputTokens}), 0)::int`,
        requestsWithTokenData: sql<number>`count(*) filter (where ${gatewayRequests.totalTokens} is not null)::int`,
        requestsMissingTokenData: sql<number>`count(*) filter (where ${gatewayRequests.totalTokens} is null)::int`,
        averageDurationMs: sql<number>`coalesce(round(avg(${gatewayRequests.durationMs})), 0)::int`,
        p50DurationMs: sql<number>`coalesce(round(percentile_cont(0.50) within group (order by ${gatewayRequests.durationMs})::numeric), 0)::int`,
        p95DurationMs: sql<number>`coalesce(round(percentile_cont(0.95) within group (order by ${gatewayRequests.durationMs})::numeric), 0)::int`,
        p99DurationMs: sql<number>`coalesce(round(percentile_cont(0.99) within group (order by ${gatewayRequests.durationMs})::numeric), 0)::int`,
        minDurationMs: sql<number>`coalesce(min(${gatewayRequests.durationMs}), 0)::int`,
        maxDurationMs: sql<number>`coalesce(max(${gatewayRequests.durationMs}), 0)::int`,
      })
      .from(gatewayRequests)
      .where(whereClause);

    const r = rows[0];
    const totalRequests = Number(r?.totalRequests ?? 0);
    const successfulRequests = Number(r?.successfulRequests ?? 0);
    const failedRequests = Number(r?.failedRequests ?? 0);
    const totalTokens = Number(r?.totalTokens ?? 0);
    const inputTokens = Number(r?.inputTokens ?? 0);
    const outputTokens = Number(r?.outputTokens ?? 0);
    const requestsWithTokenData = Number(r?.requestsWithTokenData ?? 0);
    const requestsMissingTokenData = Number(r?.requestsMissingTokenData ?? 0);

    const successRate = totalRequests > 0 ? Math.round((successfulRequests / totalRequests) * 1000) / 10 : 100;
    const errorRate = totalRequests > 0 ? Math.round((failedRequests / totalRequests) * 1000) / 10 : 0;

    return {
      totalRequests,
      successfulRequests,
      failedRequests,
      successRate,
      errorRate,
      totalTokens,
      inputTokens,
      outputTokens,
      requestsWithTokenData,
      requestsMissingTokenData,
      hasTokenData: requestsWithTokenData > 0,
      latency: {
        averageMs: Number(r?.averageDurationMs ?? 0),
        p50Ms: Number(r?.p50DurationMs ?? 0),
        p95Ms: Number(r?.p95DurationMs ?? 0),
        p99Ms: Number(r?.p99DurationMs ?? 0),
        minMs: Number(r?.minDurationMs ?? 0),
        maxMs: Number(r?.maxDurationMs ?? 0),
      },
    };
  });
}

/**
 * Tenant-scoped time-series aggregation for request and token trends.
 */
export async function getAnalyticsTrends(
  db: NovaDrizzleDb,
  actorUserId: string,
  filter: AnalyticsFilter = {},
): Promise<AnalyticsTrendPoint[]> {
  assertValidUuid(actorUserId, 'actorUserId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const { conditions, bucketInterval } = buildAnalyticsConditions(actorUserId, filter);
    const whereClause = and(...conditions);

    // Postgres date_trunc ('hour' or 'day')
    const truncUnit = bucketInterval === 'day' ? sql`'day'` : sql`'hour'`;

    const rows = await tx
      .select({
        bucket: sql<string>`to_char(date_trunc(${truncUnit}, ${gatewayRequests.createdAt} at time zone 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
        totalRequests: sql<number>`count(*)::int`,
        successfulRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'success')::int`,
        failedRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'error')::int`,
        inputTokens: sql<number>`coalesce(sum(${gatewayRequests.inputTokens}), 0)::int`,
        outputTokens: sql<number>`coalesce(sum(${gatewayRequests.outputTokens}), 0)::int`,
        totalTokens: sql<number>`coalesce(sum(${gatewayRequests.totalTokens}), 0)::int`,
        averageLatencyMs: sql<number>`coalesce(round(avg(${gatewayRequests.durationMs})), 0)::int`,
      })
      .from(gatewayRequests)
      .where(whereClause)
      .groupBy(sql`date_trunc(${truncUnit}, ${gatewayRequests.createdAt} at time zone 'UTC')`)
      .orderBy(sql`date_trunc(${truncUnit}, ${gatewayRequests.createdAt} at time zone 'UTC') ASC`);

    return rows.map((row: TrendQueryRow) => ({
      timestamp: String(row.bucket),
      totalRequests: Number(row.totalRequests ?? 0),
      successfulRequests: Number(row.successfulRequests ?? 0),
      failedRequests: Number(row.failedRequests ?? 0),
      inputTokens: Number(row.inputTokens ?? 0),
      outputTokens: Number(row.outputTokens ?? 0),
      totalTokens: Number(row.totalTokens ?? 0),
      averageLatencyMs: Number(row.averageLatencyMs ?? 0),
    }));
  });
}

/**
 * Tenant-scoped breakdown by provider.
 */
export async function getProviderAnalytics(
  db: NovaDrizzleDb,
  actorUserId: string,
  filter: AnalyticsFilter = {},
): Promise<ProviderAnalyticsItem[]> {
  assertValidUuid(actorUserId, 'actorUserId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const { conditions } = buildAnalyticsConditions(actorUserId, filter);
    const whereClause = and(...conditions);

    const rows = await tx
      .select({
        providerSlug: gatewayRequests.providerSlug,
        totalRequests: sql<number>`count(*)::int`,
        successfulRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'success')::int`,
        failedRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'error')::int`,
        inputTokens: sql<number>`coalesce(sum(${gatewayRequests.inputTokens}), 0)::int`,
        outputTokens: sql<number>`coalesce(sum(${gatewayRequests.outputTokens}), 0)::int`,
        totalTokens: sql<number>`coalesce(sum(${gatewayRequests.totalTokens}), 0)::int`,
        averageLatencyMs: sql<number>`coalesce(round(avg(${gatewayRequests.durationMs})), 0)::int`,
        p95LatencyMs: sql<number>`coalesce(round(percentile_cont(0.95) within group (order by ${gatewayRequests.durationMs})::numeric), 0)::int`,
      })
      .from(gatewayRequests)
      .where(whereClause)
      .groupBy(gatewayRequests.providerSlug)
      .orderBy(desc(sql`count(*)`));

    return rows.map((row: ProviderQueryRow) => {
      const totalRequests = Number(row.totalRequests ?? 0);
      const successfulRequests = Number(row.successfulRequests ?? 0);
      const successRate = totalRequests > 0 ? Math.round((successfulRequests / totalRequests) * 1000) / 10 : 100;

      return {
        providerSlug: String(row.providerSlug),
        totalRequests,
        successfulRequests,
        failedRequests: Number(row.failedRequests ?? 0),
        successRate,
        inputTokens: Number(row.inputTokens ?? 0),
        outputTokens: Number(row.outputTokens ?? 0),
        totalTokens: Number(row.totalTokens ?? 0),
        averageLatencyMs: Number(row.averageLatencyMs ?? 0),
        p95LatencyMs: Number(row.p95LatencyMs ?? 0),
      };
    });
  });
}

/**
 * Tenant-scoped breakdown by model.
 */
export async function getModelAnalytics(
  db: NovaDrizzleDb,
  actorUserId: string,
  filter: AnalyticsFilter = {},
): Promise<ModelAnalyticsItem[]> {
  assertValidUuid(actorUserId, 'actorUserId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const { conditions } = buildAnalyticsConditions(actorUserId, filter);
    const whereClause = and(...conditions);

    const rows = await tx
      .select({
        model: gatewayRequests.requestedModel,
        providerSlug: gatewayRequests.providerSlug,
        totalRequests: sql<number>`count(*)::int`,
        successfulRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'success')::int`,
        failedRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'error')::int`,
        inputTokens: sql<number>`coalesce(sum(${gatewayRequests.inputTokens}), 0)::int`,
        outputTokens: sql<number>`coalesce(sum(${gatewayRequests.outputTokens}), 0)::int`,
        totalTokens: sql<number>`coalesce(sum(${gatewayRequests.totalTokens}), 0)::int`,
        averageLatencyMs: sql<number>`coalesce(round(avg(${gatewayRequests.durationMs})), 0)::int`,
        p95LatencyMs: sql<number>`coalesce(round(percentile_cont(0.95) within group (order by ${gatewayRequests.durationMs})::numeric), 0)::int`,
      })
      .from(gatewayRequests)
      .where(whereClause)
      .groupBy(gatewayRequests.requestedModel, gatewayRequests.providerSlug)
      .orderBy(desc(sql`count(*)`));

    return rows.map((row: ModelQueryRow) => {
      const totalRequests = Number(row.totalRequests ?? 0);
      const successfulRequests = Number(row.successfulRequests ?? 0);
      const successRate = totalRequests > 0 ? Math.round((successfulRequests / totalRequests) * 1000) / 10 : 100;

      return {
        model: String(row.model),
        providerSlug: String(row.providerSlug),
        totalRequests,
        successfulRequests,
        failedRequests: Number(row.failedRequests ?? 0),
        successRate,
        inputTokens: Number(row.inputTokens ?? 0),
        outputTokens: Number(row.outputTokens ?? 0),
        totalTokens: Number(row.totalTokens ?? 0),
        averageLatencyMs: Number(row.averageLatencyMs ?? 0),
        p95LatencyMs: Number(row.p95LatencyMs ?? 0),
      };
    });
  });
}

/**
 * Tenant-scoped breakdown by API group.
 * Clearly separates gateway user request count, total upstream attempts, and failover attempts.
 */
export async function getApiGroupAnalytics(
  db: NovaDrizzleDb,
  actorUserId: string,
  filter: AnalyticsFilter = {},
): Promise<ApiGroupAnalyticsItem[]> {
  assertValidUuid(actorUserId, 'actorUserId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const { conditions } = buildAnalyticsConditions(actorUserId, filter);
    const whereClause = and(...conditions);

    const rows = await tx
      .select({
        groupId: gatewayRequests.groupId,
        groupName: sql<string>`coalesce(${apiGroups.name}, 'Direct Vault / Ungrouped')`,
        gatewayRequests: sql<number>`count(*)::int`,
        totalAttempts: sql<number>`coalesce(sum(1 + ${gatewayRequests.retryCount}), count(*))::int`,
        failoverAttempts: sql<number>`coalesce(sum(${gatewayRequests.retryCount}), 0)::int`,
        successfulRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'success')::int`,
        failedRequests: sql<number>`count(*) filter (where ${gatewayRequests.status} = 'error')::int`,
        totalTokens: sql<number>`coalesce(sum(${gatewayRequests.totalTokens}), 0)::int`,
        averageLatencyMs: sql<number>`coalesce(round(avg(${gatewayRequests.durationMs})), 0)::int`,
        p95LatencyMs: sql<number>`coalesce(round(percentile_cont(0.95) within group (order by ${gatewayRequests.durationMs})::numeric), 0)::int`,
      })
      .from(gatewayRequests)
      .leftJoin(apiGroups, eq(apiGroups.id, gatewayRequests.groupId))
      .where(whereClause)
      .groupBy(gatewayRequests.groupId, apiGroups.name)
      .orderBy(desc(sql`count(*)`));

    return rows.map((row: GroupQueryRow) => {
      const gatewayRequestsCount = Number(row.gatewayRequests ?? 0);
      const successfulRequests = Number(row.successfulRequests ?? 0);
      const successRate = gatewayRequestsCount > 0 ? Math.round((successfulRequests / gatewayRequestsCount) * 1000) / 10 : 100;

      return {
        groupId: row.groupId ? String(row.groupId) : null,
        groupName: String(row.groupName),
        gatewayRequests: gatewayRequestsCount,
        totalAttempts: Number(row.totalAttempts ?? gatewayRequestsCount),
        failoverAttempts: Number(row.failoverAttempts ?? 0),
        successfulRequests,
        failedRequests: Number(row.failedRequests ?? 0),
        successRate,
        totalTokens: Number(row.totalTokens ?? 0),
        averageLatencyMs: Number(row.averageLatencyMs ?? 0),
        p95LatencyMs: Number(row.p95LatencyMs ?? 0),
      };
    });
  });
}

/**
 * Tenant-scoped query returning request rows for CSV export.
 * Limits export to 5,000 rows to prevent memory exhaustion.
 */
export async function getExportAnalyticsData(
  db: NovaDrizzleDb,
  actorUserId: string,
  filter: AnalyticsFilter = {},
  maxRows = 5000,
): Promise<ExportAnalyticsRow[]> {
  assertValidUuid(actorUserId, 'actorUserId');
  const limit = Math.min(Math.max(maxRows, 1), 10000);

  return withTenantTx(db, actorUserId, async (tx) => {
    const { conditions } = buildAnalyticsConditions(actorUserId, filter);
    const whereClause = and(...conditions);

    const rows = await tx
      .select({
        requestId: gatewayRequests.requestId,
        createdAt: gatewayRequests.createdAt,
        projectName: projects.name,
        providerSlug: gatewayRequests.providerSlug,
        requestedModel: gatewayRequests.requestedModel,
        resolvedModel: gatewayRequests.resolvedModel,
        groupName: sql<string>`coalesce(${apiGroups.name}, 'None')`,
        status: gatewayRequests.status,
        httpStatus: gatewayRequests.httpStatus,
        isStreaming: gatewayRequests.isStreaming,
        durationMs: gatewayRequests.durationMs,
        inputTokens: gatewayRequests.inputTokens,
        outputTokens: gatewayRequests.outputTokens,
        totalTokens: gatewayRequests.totalTokens,
        retryCount: gatewayRequests.retryCount,
        failoverReason: gatewayRequests.failoverReason,
        errorCode: gatewayRequests.errorCode,
      })
      .from(gatewayRequests)
      .innerJoin(projects, eq(projects.id, gatewayRequests.projectId))
      .leftJoin(apiGroups, eq(apiGroups.id, gatewayRequests.groupId))
      .where(whereClause)
      .orderBy(desc(gatewayRequests.createdAt))
      .limit(limit);

    return rows.map((r: ExportQueryRow) => ({
      requestId: String(r.requestId),
      createdAt: r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt),
      projectName: String(r.projectName),
      providerSlug: String(r.providerSlug),
      requestedModel: String(r.requestedModel),
      resolvedModel: String(r.resolvedModel),
      groupName: String(r.groupName),
      status: String(r.status),
      httpStatus: Number(r.httpStatus),
      isStreaming: Boolean(r.isStreaming),
      durationMs: Number(r.durationMs),
      inputTokens: r.inputTokens != null ? Number(r.inputTokens) : null,
      outputTokens: r.outputTokens != null ? Number(r.outputTokens) : null,
      totalTokens: r.totalTokens != null ? Number(r.totalTokens) : null,
      retryCount: Number(r.retryCount ?? 0),
      failoverReason: r.failoverReason ? String(r.failoverReason) : null,
      errorCode: r.errorCode ? String(r.errorCode) : null,
    }));
  });
}
