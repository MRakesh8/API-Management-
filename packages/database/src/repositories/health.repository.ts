import { and, desc, eq } from 'drizzle-orm';
import type { NovaDrizzleDb } from '../client.js';
import { assertValidUuid, withTenantTx } from '../rls.js';
import {
  credentialHealthChecks,
  providerCredentials,
  providers,
  type CredentialHealthCheckRow,
} from '../schema/index.js';
import {
  toCredentialDto,
  type ProviderCredentialDto,
} from './credentials.repository.js';

export interface RecordHealthCheckInput {
  credentialId: string;
  projectId: string;
  providerId: string;
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  checkType: 'scheduled' | 'manual' | 'passive';
  latencyMs: number;
  httpStatus?: number | null;
  failureClassification?: string | null;
  errorMessage?: string | null;
}

export interface CredentialHealthCheckDto {
  id: string;
  projectId: string;
  credentialId: string;
  providerId: string;
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  checkType: 'scheduled' | 'manual' | 'passive';
  latencyMs: number;
  httpStatus: number | null;
  failureClassification: string | null;
  errorMessage: string | null;
  createdAt: Date;
}

export interface ProviderHealthSummaryItem {
  providerSlug: string;
  displayName: string;
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  totalCount: number;
  healthyCount: number;
}

export interface ProjectHealthSummaryDto {
  projectId: string;
  overallStatus: 'healthy' | 'degraded' | 'unhealthy' | 'no_credentials';
  counts: {
    healthy: number;
    degraded: number;
    unhealthy: number;
    unknown: number;
    disabled: number;
    total: number;
  };
  providers: ProviderHealthSummaryItem[];
  lastCheckedAt: Date | null;
}

export interface CredentialHealthDto {
  credentialId: string;
  providerSlug: string;
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown' | 'disabled';
  lastHealthCheckedAt: Date | null;
  lastHealthyAt: Date | null;
  consecutiveFailureCount: number;
  lastFailureReason: string | null;
  lastFailureClassification: string | null;
  latencyMs: number | null;
}

export class CredentialNotFoundError extends Error {
  constructor(message = 'Credential not found.') {
    super(message);
    this.name = 'CredentialNotFoundError';
  }
}

function toCheckDto(row: CredentialHealthCheckRow): CredentialHealthCheckDto {
  return {
    id: row.id,
    projectId: row.projectId,
    credentialId: row.credentialId,
    providerId: row.providerId,
    status: row.status as 'healthy' | 'degraded' | 'unhealthy' | 'unknown',
    checkType: row.checkType as 'scheduled' | 'manual' | 'passive',
    latencyMs: row.latencyMs,
    httpStatus: row.httpStatus,
    failureClassification: row.failureClassification,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt,
  };
}

/**
 * Records a health check outcome (scheduled, manual, or passive) and updates the
 * credential's health state, consecutive failure count, and timestamps in a single tenant transaction.
 */
export async function recordHealthCheck(
  db: NovaDrizzleDb,
  actorUserId: string,
  input: RecordHealthCheckInput,
): Promise<{ credential: ProviderCredentialDto; check: CredentialHealthCheckDto }> {
  assertValidUuid(input.projectId, 'projectId');
  assertValidUuid(input.credentialId, 'credentialId');

  return withTenantTx(db, actorUserId, async (tx) => {
    // 1. Fetch current credential under tenant isolation
    const existing = await tx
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

    const match = existing[0];
    if (!match) {
      throw new CredentialNotFoundError();
    }

    const currentCred = match.cred;
    const now = new Date();

    // 2. Compute state transition
    let newHealthStatus: 'healthy' | 'degraded' | 'unhealthy' | 'unknown' | 'disabled';
    let newConsecutiveFailures: number;
    let newLastHealthyAt = currentCred.lastHealthyAt;

    if (currentCred.status === 'disabled') {
      newHealthStatus = 'disabled';
      newConsecutiveFailures = currentCred.consecutiveFailureCount;
    } else if (input.status === 'healthy') {
      newHealthStatus = input.latencyMs > 4000 ? 'degraded' : 'healthy';
      newConsecutiveFailures = 0;
      newLastHealthyAt = now;
    } else {
      newConsecutiveFailures = (currentCred.consecutiveFailureCount ?? 0) + 1;
      if (
        input.failureClassification === 'auth_failure' ||
        input.failureClassification === 'invalid_key'
      ) {
        newHealthStatus = 'unhealthy';
      } else if (input.failureClassification === 'rate_limit') {
        newHealthStatus = 'degraded';
      } else if (newConsecutiveFailures >= 3) {
        newHealthStatus = 'unhealthy';
      } else {
        newHealthStatus = 'degraded';
      }
    }

    // 3. Update credential table
    const [updatedRow] = await tx
      .update(providerCredentials)
      .set({
        healthStatus: newHealthStatus,
        lastHealthCheckedAt: now,
        lastHealthyAt: newLastHealthyAt,
        consecutiveFailureCount: newConsecutiveFailures,
        lastFailureReason: input.status === 'healthy' ? null : (input.errorMessage ?? null),
        lastFailureClassification:
          input.status === 'healthy' ? null : (input.failureClassification ?? null),
        healthLatencyMs: input.latencyMs,
        updatedAt: now,
      })
      .where(
        and(
          eq(providerCredentials.id, input.credentialId),
          eq(providerCredentials.projectId, input.projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
        ),
      )
      .returning();

    if (!updatedRow) {
      throw new CredentialNotFoundError();
    }

    // 4. Insert into check history log
    const insertedCheck = await tx
      .insert(credentialHealthChecks)
      .values({
        projectId: input.projectId,
        ownerUserId: actorUserId,
        credentialId: input.credentialId,
        providerId: input.providerId,
        status: input.status,
        checkType: input.checkType,
        latencyMs: input.latencyMs,
        httpStatus: input.httpStatus ?? null,
        failureClassification: input.failureClassification ?? null,
        errorMessage: input.errorMessage ?? null,
        createdAt: now,
      })
      .returning();

    const credential = toCredentialDto(updatedRow, {
      slug: match.providerSlug,
      displayName: match.providerDisplayName,
    });

    return {
      credential,
      check: toCheckDto(insertedCheck[0]!),
    };
  });
}

/**
 * Lists recent health check history for a credential under tenant isolation.
 */
export async function getCredentialHealthHistory(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  credentialId: string,
  limit = 20,
): Promise<CredentialHealthCheckDto[]> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(credentialId, 'credentialId');

  const boundedLimit = Math.max(1, Math.min(limit, 100));

  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select()
      .from(credentialHealthChecks)
      .where(
        and(
          eq(credentialHealthChecks.credentialId, credentialId),
          eq(credentialHealthChecks.projectId, projectId),
          eq(credentialHealthChecks.ownerUserId, actorUserId),
        ),
      )
      .orderBy(desc(credentialHealthChecks.createdAt))
      .limit(boundedLimit);

    return rows.map(toCheckDto);
  });
}

/**
 * Returns current health status for a specific credential under tenant isolation.
 */
export async function getCredentialHealth(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
  credentialId: string,
): Promise<CredentialHealthDto | null> {
  assertValidUuid(projectId, 'projectId');
  assertValidUuid(credentialId, 'credentialId');

  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select({
        cred: providerCredentials,
        providerSlug: providers.slug,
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

    const match = rows[0];
    if (!match) return null;

    return {
      credentialId: match.cred.id,
      providerSlug: match.providerSlug,
      status: match.cred.healthStatus as 'healthy' | 'degraded' | 'unhealthy' | 'unknown' | 'disabled',
      lastHealthCheckedAt: match.cred.lastHealthCheckedAt,
      lastHealthyAt: match.cred.lastHealthyAt,
      consecutiveFailureCount: match.cred.consecutiveFailureCount,
      lastFailureReason: match.cred.lastFailureReason,
      lastFailureClassification: match.cred.lastFailureClassification,
      latencyMs: match.cred.healthLatencyMs,
    };
  });
}

/**
 * Returns aggregated health summary for a project under tenant isolation.
 */
export async function getProjectHealthSummary(
  db: NovaDrizzleDb,
  actorUserId: string,
  projectId: string,
): Promise<ProjectHealthSummaryDto> {
  assertValidUuid(projectId, 'projectId');

  return withTenantTx(db, actorUserId, async (tx) => {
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
          eq(providerCredentials.projectId, projectId),
          eq(providerCredentials.ownerUserId, actorUserId),
        ),
      );

    const counts = {
      healthy: 0,
      degraded: 0,
      unhealthy: 0,
      unknown: 0,
      disabled: 0,
      total: credRows.length,
    };

    const providerMap = new Map<
      string,
      {
        slug: string;
        displayName: string;
        healthyCount: number;
        totalCount: number;
        statuses: string[];
      }
    >();

    let latestCheck: Date | null = null;

    for (const r of credRows) {
      const c = r.cred;
      const status = (c.status === 'disabled' ? 'disabled' : c.healthStatus) as
        | 'healthy'
        | 'degraded'
        | 'unhealthy'
        | 'unknown'
        | 'disabled';

      if (status === 'healthy') counts.healthy += 1;
      else if (status === 'degraded') counts.degraded += 1;
      else if (status === 'unhealthy') counts.unhealthy += 1;
      else if (status === 'disabled') counts.disabled += 1;
      else counts.unknown += 1;

      if (c.lastHealthCheckedAt) {
        if (!latestCheck || c.lastHealthCheckedAt > latestCheck) {
          latestCheck = c.lastHealthCheckedAt;
        }
      }

      const pEntry = providerMap.get(r.providerSlug) ?? {
        slug: r.providerSlug,
        displayName: r.providerDisplayName,
        healthyCount: 0,
        totalCount: 0,
        statuses: [] as string[],
      };
      pEntry.totalCount += 1;
      if (status === 'healthy') pEntry.healthyCount += 1;
      pEntry.statuses.push(status);
      providerMap.set(r.providerSlug, pEntry);
    }

    const providerSummaries: ProviderHealthSummaryItem[] = Array.from(providerMap.values()).map(
      (p) => {
        let pStatus: 'healthy' | 'degraded' | 'unhealthy' | 'unknown' = 'healthy';
        if (p.statuses.includes('unhealthy')) {
          pStatus = p.healthyCount > 0 ? 'degraded' : 'unhealthy';
        } else if (p.statuses.includes('degraded')) {
          pStatus = 'degraded';
        } else if (p.statuses.every((s) => s === 'unknown' || s === 'disabled')) {
          pStatus = 'unknown';
        }
        return {
          providerSlug: p.slug,
          displayName: p.displayName,
          status: pStatus,
          totalCount: p.totalCount,
          healthyCount: p.healthyCount,
        };
      },
    );

    // Compute overall project health
    const activeTotal = counts.healthy + counts.degraded + counts.unhealthy + counts.unknown;
    let overallStatus: 'healthy' | 'degraded' | 'unhealthy' | 'no_credentials' = 'healthy';

    if (activeTotal === 0) {
      overallStatus = 'no_credentials';
    } else if (counts.unhealthy === activeTotal) {
      overallStatus = 'unhealthy';
    } else if (counts.degraded > 0 || counts.unhealthy > 0) {
      overallStatus = 'degraded';
    } else {
      overallStatus = 'healthy';
    }

    return {
      projectId,
      overallStatus,
      counts,
      providers: providerSummaries,
      lastCheckedAt: latestCheck,
    };
  });
}
