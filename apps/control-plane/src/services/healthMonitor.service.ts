import {
  extractRows,
  getCredentialSecretMaterial,
  HealthCredentialNotFoundError,
  recordHealthCheck,
  sql,
  type DatabaseConnection,
  type ProviderCredentialDto,
} from '@nova/database';
import type { Logger } from '@nova/observability';
import {
  getProviderDriver,
  type ProviderHealthCheckOptions,
  type ProviderHealthCheckResult,
} from '@nova/providers';
import type { NovaRedisCache } from '@nova/redis';
import { decryptCredentialSecret, type KekKeyring } from '@nova/security';

export class ConcurrentHealthCheckError extends Error {
  constructor(message = 'A health check is already in progress for this credential.') {
    super(message);
    this.name = 'ConcurrentHealthCheckError';
  }
}

export class HealthCheckUnsupportedError extends Error {
  constructor(message = 'Health checks are not supported for this provider.') {
    super(message);
    this.name = 'HealthCheckUnsupportedError';
  }
}

export class CredentialDisabledError extends Error {
  constructor(message = 'Cannot run health check on a disabled credential.') {
    super(message);
    this.name = 'CredentialDisabledError';
  }
}

export interface HealthMonitorServiceDeps {
  dbConn: DatabaseConnection;
  cache: NovaRedisCache;
  kekKeyring: KekKeyring;
  logger: Logger;
  intervalMs?: number;
  probeTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  lookupFn?: (hostname: string, options: { all: boolean }) => Promise<Array<{ address: string; family: number }>>;
}

export interface ExecuteCheckResult {
  credential: ProviderCredentialDto;
  result: ProviderHealthCheckResult;
}

/**
 * Executes a health check against an upstream provider for a specific credential,
 * protecting against concurrent check storms and ensuring credential secrecy.
 */
export async function executeCredentialHealthCheck(
  deps: HealthMonitorServiceDeps,
  actorUserId: string,
  projectId: string,
  credentialId: string,
  checkType: 'manual' | 'scheduled' = 'manual',
  options?: ProviderHealthCheckOptions,
): Promise<ExecuteCheckResult> {
  // 1. Acquire concurrency lock to avoid duplicate health-check storms
  const acquired = await deps.cache.acquireHealthCheckLock(credentialId, 20);
  if (!acquired) {
    throw new ConcurrentHealthCheckError();
  }

  let decryptedKey: string | null = null;
  try {
    // 2. Fetch credential secret material under tenant isolation
    const material = await getCredentialSecretMaterial(
      deps.dbConn.db,
      actorUserId,
      projectId,
      credentialId,
    );

    if (!material) {
      throw new HealthCredentialNotFoundError('Credential not found.');
    }

    if (material.status === 'disabled') {
      throw new CredentialDisabledError();
    }

    const driver = getProviderDriver(material.providerSlug);
    if (!driver || typeof driver.checkHealth !== 'function') {
      throw new HealthCheckUnsupportedError(
        `Health monitoring is not supported for provider '${material.providerSlug}'.`,
      );
    }

    // 3. Decrypt credential secret in memory
    decryptedKey = decryptCredentialSecret({
      encryptedSecret: material.encryptedSecret,
      wrappedDek: material.wrappedDek,
      keyVersion: material.keyVersion,
      projectId,
      credentialId,
      providerSlug: material.providerSlug,
      keyring: deps.kekKeyring,
    });

    // 4. Run probe with timeout
    const timeoutMs = options?.timeoutMs ?? deps.probeTimeoutMs ?? 8000;
    const probeResult = await driver.checkHealth(decryptedKey, {
      ...options,
      timeoutMs,
      fetchImpl: deps.fetchImpl ?? options?.fetchImpl,
      lookupFn: deps.lookupFn ?? options?.lookupFn,
    });

    // 5. Record result in database under tenant transaction
    const { credential } = await recordHealthCheck(deps.dbConn.db, actorUserId, {
      credentialId,
      projectId,
      providerId: material.providerId,
      status: probeResult.status,
      checkType,
      latencyMs: probeResult.latencyMs,
      httpStatus: probeResult.httpStatus ?? null,
      failureClassification: probeResult.failureClassification ?? null,
      errorMessage: probeResult.errorMessage ?? null,
    });

    // 6. Cache health state in Redis
    await deps.cache.setCachedCredentialHealth(credentialId, {
      status: probeResult.status,
      latencyMs: probeResult.latencyMs,
      httpStatus: probeResult.httpStatus,
      checkedAt: probeResult.checkedAt,
      consecutiveFailures: credential.consecutiveFailureCount,
    });

    return { credential, result: probeResult };
  } finally {
    // WIPE decrypted secret from memory immediately
    decryptedKey = null;
    await deps.cache.releaseHealthCheckLock(credentialId);
  }
}

/**
 * Background health monitoring service for periodic credential probes.
 */
export class HealthMonitorService {
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(private readonly deps: HealthMonitorServiceDeps) {}

  start(): void {
    if (this.timer) return;
    const intervalMs = this.deps.intervalMs ?? 60_000;
    this.timer = setInterval(() => {
      void this.pollAndCheck();
    }, intervalMs);
    this.deps.logger.info({ intervalMs }, 'Provider health monitoring service started');
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      this.deps.logger.info('Provider health monitoring service stopped');
    }
  }

  async pollAndCheck(): Promise<number> {
    if (this.isRunning) return 0;
    this.isRunning = true;

    try {
      // Distributed lock to prevent multi-instance scheduler collision
      const lockAcquired = await this.deps.cache.acquireSchedulerLock(50);
      if (!lockAcquired) {
        return 0;
      }

      // Query credentials needing check using SECURITY DEFINER function
      const res = await this.deps.dbConn.db.execute(sql`
        SELECT
          credential_id,
          project_id,
          owner_user_id,
          provider_slug,
          consecutive_failure_count,
          health_status
        FROM nova_cron_list_credentials_for_health_check(10);
      `);

      const candidates = extractRows<{
        credential_id: string;
        project_id: string;
        owner_user_id: string;
        provider_slug: string;
        consecutive_failure_count: number;
        health_status: string;
      }>(res);

      if (candidates.length === 0) {
        return 0;
      }

      let checkedCount = 0;
      for (const cand of candidates) {
        try {
          await executeCredentialHealthCheck(
            this.deps,
            cand.owner_user_id,
            cand.project_id,
            cand.credential_id,
            'scheduled',
          );
          checkedCount += 1;
        } catch (err: unknown) {
          if (err instanceof ConcurrentHealthCheckError) {
            // Already checking; skip
            continue;
          }
          this.deps.logger.warn(
            {
              credentialId: cand.credential_id,
              projectId: cand.project_id,
              err: err instanceof Error ? err.message : String(err),
            },
            'Background provider health check failed for candidate',
          );
        }
      }

      return checkedCount;
    } catch (err: unknown) {
      this.deps.logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'Error during health check polling round',
      );
      return 0;
    } finally {
      this.isRunning = false;
    }
  }
}
