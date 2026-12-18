import { sql } from 'drizzle-orm';
import { extractRows, type DatabaseConnection, type NovaDrizzleDb } from '@nova/database';
import { GatewayError } from './errors.js';

export interface SelectedCredential {
  credentialId: string;
  groupId: string | null;
  providerSlug: string;
  encryptedSecret: string;
  wrappedDek: string;
  keyVersion: number;
}

export interface CandidateCredential {
  credentialId: string;
  groupId: string | null;
  providerSlug: string;
  encryptedSecret: string;
  wrappedDek: string;
  keyVersion: number;
  healthStatus: string;
  healthLatencyMs: number | null;
  priorityTier: number;
  weight: number;
  routingStrategy: string;
  failoverEnabled: boolean;
  maxFailoverAttempts: number;
  circuitBreakerEnabled: boolean;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function selectCandidatePool(
  dbOrConn: NovaDrizzleDb | DatabaseConnection,
  projectId: string,
  providerSlug: string,
  requestedGroupId?: string,
  limit = 5,
  excludeIds: string[] = [],
): Promise<CandidateCredential[]> {
  const db =
    'db' in dbOrConn && dbOrConn.db && typeof (dbOrConn.db as NovaDrizzleDb).execute === 'function'
      ? (dbOrConn.db as NovaDrizzleDb)
      : (dbOrConn as NovaDrizzleDb);

  // 1. Validate requested group ID if provided
  if (requestedGroupId !== undefined && requestedGroupId !== null && requestedGroupId.trim() !== '') {
    const trimmedGroup = requestedGroupId.trim();
    if (!UUID_REGEX.test(trimmedGroup)) {
      throw new GatewayError(400, 'INVALID_REQUEST', 'Group ID must be a valid UUID format.');
    }
    requestedGroupId = trimmedGroup;
  } else {
    requestedGroupId = undefined;
  }

  const excludeParam =
    excludeIds && excludeIds.length > 0
      ? sql`ARRAY[${sql.join(
          excludeIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}]`
      : sql`ARRAY[]::uuid[]`;

  // 2. Query pool from SECURITY DEFINER function nova_gateway_select_eligible_credentials_pool
  const res = await db.execute(sql`
    SELECT
      credential_id,
      group_id,
      provider_slug,
      encrypted_secret,
      wrapped_dek,
      key_version,
      health_status,
      health_latency_ms,
      priority_tier,
      weight,
      routing_strategy,
      failover_enabled,
      max_failover_attempts,
      circuit_breaker_enabled
    FROM nova_gateway_select_eligible_credentials_pool(
      ${projectId}::uuid,
      ${providerSlug}::text,
      ${requestedGroupId ? sql`${requestedGroupId}::uuid` : sql`NULL`},
      ${limit}::integer,
      ${excludeParam}
    );
  `);

  const rows = extractRows<{
    credential_id: string;
    group_id: string | null;
    provider_slug: string;
    encrypted_secret: string;
    wrapped_dek: string;
    key_version: number;
    health_status: string;
    health_latency_ms: number | null;
    priority_tier: number;
    weight: number;
    routing_strategy: string;
    failover_enabled: boolean;
    max_failover_attempts: number;
    circuit_breaker_enabled: boolean;
  }>(res);

  if (rows.length === 0) {
    if (requestedGroupId) {
      throw new GatewayError(
        404,
        'GROUP_NOT_FOUND',
        `API Group '${requestedGroupId}' not found or has no active valid credentials for provider '${providerSlug}'.`,
      );
    }
    throw new GatewayError(
      422,
      'NO_ELIGIBLE_CREDENTIAL',
      `No active provider credentials configured for provider '${providerSlug}' in this project. Please configure a credential in the Provider Credential Vault.`,
    );
  }

  const candidates: CandidateCredential[] = rows.map((r) => ({
    credentialId: r.credential_id,
    groupId: r.group_id,
    providerSlug: r.provider_slug,
    encryptedSecret: r.encrypted_secret,
    wrappedDek: r.wrapped_dek,
    keyVersion: r.key_version,
    healthStatus: r.health_status,
    healthLatencyMs: r.health_latency_ms,
    priorityTier: r.priority_tier,
    weight: r.weight,
    routingStrategy: r.routing_strategy,
    failoverEnabled: r.failover_enabled,
    maxFailoverAttempts: r.max_failover_attempts,
    circuitBreakerEnabled: r.circuit_breaker_enabled,
  }));

  return applyWeightedRouting(candidates);
}

export const AUTO_FALLBACK_MODELS: Record<string, string[]> = {
  gemini: [
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
    'gemini-flash-latest',
    'gemini-flash-lite-latest',
    'gemini-2.5-flash-lite',
    'gemini-2.5-pro',
    'gemini-2.5-flash',
    'gemini-2.0-flash',
  ],
  openai: ['gpt-4o-mini', 'gpt-4o'],
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
};

const AUTO_DEFAULT_MODELS: Record<string, string> = {
  gemini: 'gemini-3.5-flash-lite',
  openai: 'gpt-4o-mini',
  groq: 'llama-3.3-70b-versatile',
};

const AUTO_HEALTH_RANK: Record<string, number> = {
  healthy: 1,
  unknown: 2,
  degraded: 3,
};

export interface AutoProviderSelection {
  providerSlug: string;
  resolvedModel: string;
  candidates: CandidateCredential[];
}

/**
 * Selects the highest-priority, healthiest active provider pool across all
 * supported providers when a caller specifies `model: "auto"`.
 */
export async function selectAutoProviderPool(
  dbOrConn: NovaDrizzleDb | DatabaseConnection,
  projectId: string,
  requestedGroupId?: string,
  limit = 5,
): Promise<AutoProviderSelection> {
  const providerSlugs = Object.keys(AUTO_DEFAULT_MODELS);
  const results = await Promise.allSettled(
    providerSlugs.map(async (slug) => ({
      slug,
      candidates: await selectCandidatePool(dbOrConn, projectId, slug, requestedGroupId, limit),
    })),
  );

  const availablePools: Array<{ slug: string; candidates: CandidateCredential[] }> = [];
  let sawGroupNotFound = false;

  for (const res of results) {
    if (res.status === 'fulfilled' && res.value.candidates.length > 0) {
      availablePools.push(res.value);
    } else if (
      res.status === 'rejected' &&
      res.reason instanceof GatewayError &&
      res.reason.code === 'GROUP_NOT_FOUND'
    ) {
      sawGroupNotFound = true;
    } else if (res.status === 'rejected' && !(res.reason instanceof GatewayError)) {
      throw res.reason;
    }
  }

  if (availablePools.length === 0) {
    if (requestedGroupId && sawGroupNotFound) {
      throw new GatewayError(
        404,
        'GROUP_NOT_FOUND',
        `API Group '${requestedGroupId}' not found or has no active valid credentials.`,
      );
    }
    throw new GatewayError(
      422,
      'NO_ELIGIBLE_CREDENTIAL',
      'No active provider credentials configured in this project. Please configure a credential in the Provider Credential Vault.',
    );
  }

  availablePools.sort((a, b) => {
    const topA = a.candidates[0]!;
    const topB = b.candidates[0]!;
    if (topA.priorityTier !== topB.priorityTier) {
      return topA.priorityTier - topB.priorityTier;
    }
    const healthA = AUTO_HEALTH_RANK[topA.healthStatus] ?? 4;
    const healthB = AUTO_HEALTH_RANK[topB.healthStatus] ?? 4;
    if (healthA !== healthB) {
      return healthA - healthB;
    }
    const latA = topA.healthLatencyMs ?? Number.MAX_SAFE_INTEGER;
    const latB = topB.healthLatencyMs ?? Number.MAX_SAFE_INTEGER;
    return latA - latB;
  });

  const winner = availablePools[0]!;
  return {
    providerSlug: winner.slug,
    resolvedModel: AUTO_DEFAULT_MODELS[winner.slug] ?? 'gemini-2.5-flash',
    candidates: winner.candidates,
  };
}

/**
 * Applies proportional weighted random selection without replacement to candidates
 * when routingStrategy is 'weighted'.
 *
 * Preserves health priority (healthy before degraded) and priority tiers.
 * Zero/negative/invalid weights are safely handled and placed at the tail of the pool.
 * Deterministic ordering is strictly preserved for 'health_priority' and 'latency_optimized'.
 */
export function applyWeightedRouting(candidates: CandidateCredential[]): CandidateCredential[] {
  if (candidates.length <= 1) {
    return candidates;
  }

  // Check if any candidate group uses weighted routing
  const hasWeighted = candidates.some((c) => c.routingStrategy === 'weighted');
  if (!hasWeighted) {
    return candidates;
  }

  // Partition candidates by priority tier and health status to preserve hierarchy
  const tierMap = new Map<string, CandidateCredential[]>();
  for (const c of candidates) {
    if (c.routingStrategy !== 'weighted') {
      return candidates;
    }
    const healthRank = c.healthStatus === 'healthy' ? 1 : c.healthStatus === 'unknown' ? 2 : 3;
    const key = `${c.priorityTier ?? 1}:${healthRank}`;
    const list = tierMap.get(key) || [];
    list.push(c);
    tierMap.set(key, list);
  }

  const result: CandidateCredential[] = [];

  for (const list of tierMap.values()) {
    if (list.length <= 1) {
      result.push(...list);
      continue;
    }

    // Separate positive-weight candidates from zero/invalid-weight candidates
    const positivePool: { candidate: CandidateCredential; weight: number }[] = [];
    const zeroPool: CandidateCredential[] = [];

    for (const item of list) {
      const rawWeight = Number(item.weight);
      const safeWeight = Number.isFinite(rawWeight) && rawWeight > 0 ? rawWeight : 0;
      if (safeWeight > 0) {
        positivePool.push({ candidate: item, weight: safeWeight });
      } else {
        zeroPool.push(item);
      }
    }

    // Weighted sampling without replacement from positivePool
    const sampledTier: CandidateCredential[] = [];
    while (positivePool.length > 0) {
      const totalWeight = positivePool.reduce((sum, item) => sum + item.weight, 0);
      let randomVal = Math.random() * totalWeight;

      let selectedIndex = positivePool.length - 1;
      for (let i = 0; i < positivePool.length; i++) {
        randomVal -= positivePool[i]!.weight;
        if (randomVal <= 0) {
          selectedIndex = i;
          break;
        }
      }

      const [selected] = positivePool.splice(selectedIndex, 1);
      if (selected) {
        sampledTier.push(selected.candidate);
      }
    }

    result.push(...sampledTier, ...zeroPool);
  }

  return result;
}

export async function selectEligibleCredential(
  db: NovaDrizzleDb,
  projectId: string,
  providerSlug: string,
  requestedGroupId?: string,
): Promise<SelectedCredential> {
  const pool = await selectCandidatePool(db, projectId, providerSlug, requestedGroupId, 1);
  const match = pool[0]!;
  return {
    credentialId: match.credentialId,
    groupId: match.groupId,
    providerSlug: match.providerSlug,
    encryptedSecret: match.encryptedSecret,
    wrappedDek: match.wrappedDek,
    keyVersion: match.keyVersion,
  };
}
