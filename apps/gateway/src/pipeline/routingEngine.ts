import type { Logger } from '@nova/observability';
import { ProviderError } from '@nova/providers';
import type { NovaRedisCache } from '@nova/redis';
import type { CandidateCredential } from './credentialSelector.js';
import { GatewayError } from './errors.js';

export function isRetryableError(err: unknown): boolean {
  if (!err) return false;

  // Client aborts must never be retried
  if (
    (err instanceof Error && err.name === 'AbortError') ||
    (typeof err === 'object' &&
      err !== null &&
      'name' in err &&
      (err as { name?: string }).name === 'AbortError')
  ) {
    return false;
  }

  const isProvErr =
    err instanceof ProviderError ||
    (typeof err === 'object' &&
      err !== null &&
      'statusCode' in err &&
      'code' in err &&
      (err as { name?: string }).name === 'ProviderError');

  if (isProvErr) {
    const provErr = err as { statusCode: number; code: string };
    if (provErr.statusCode === 429 || provErr.statusCode >= 500) {
      return true;
    }
    if (
      provErr.code === 'RATE_LIMIT' ||
      provErr.code === 'PROVIDER_OUTAGE' ||
      provErr.code === 'TIMEOUT' ||
      provErr.code === 'NETWORK_FAILURE'
    ) {
      return true;
    }
    return false;
  }

  const isGwErr =
    err instanceof GatewayError ||
    (typeof err === 'object' &&
      err !== null &&
      'statusCode' in err &&
      'code' in err &&
      (err as { name?: string }).name === 'GatewayError');

  if (isGwErr) {
    const gwErr = err as { statusCode: number; code: string };
    if (
      gwErr.statusCode === 429 ||
      gwErr.statusCode === 502 ||
      gwErr.statusCode === 503 ||
      gwErr.statusCode === 504
    ) {
      return true;
    }
    if (
      gwErr.code === 'GATEWAY_TIMEOUT' ||
      gwErr.code === 'RATE_LIMITED' ||
      gwErr.code === 'CIRCUIT_BREAKER_OPEN'
    ) {
      return true;
    }
    return false;
  }

  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    msg.includes('timeout') ||
    msg.includes('timedout') ||
    msg.includes('etimedout') ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('connection error')
  ) {
    return true;
  }

  return false;
}

export interface ExecuteWithFailoverOptions<T> {
  candidates: CandidateCredential[];
  cache: NovaRedisCache;
  logger: Logger;
  abortSignal?: AbortSignal;
  execute: (candidate: CandidateCredential, attempt: number) => Promise<T>;
  onFailover?: (
    fromCandidate: CandidateCredential,
    toCandidate: CandidateCredential,
    err: unknown,
    attempt: number,
  ) => void;
}

export interface FailoverExecutionResult<T> {
  result: T;
  selectedCandidate: CandidateCredential;
  attemptCount: number;
  retryCount: number;
  attemptedCredentialIds: string[];
  failoverReason: string | null;
  circuitBreakerStatus: string | null;
}

export async function executeWithFailover<T>(
  options: ExecuteWithFailoverOptions<T>,
): Promise<FailoverExecutionResult<T>> {
  const { candidates, cache, logger, abortSignal, execute, onFailover } = options;

  if (candidates.length === 0) {
    throw new GatewayError(
      422,
      'NO_ELIGIBLE_CREDENTIAL',
      'No eligible provider credentials available for request.',
    );
  }

  const firstCandidate = candidates[0]!;
  const failoverEnabled = firstCandidate.failoverEnabled !== false;
  const maxAttempts = failoverEnabled
    ? Math.min(candidates.length, Math.max(1, firstCandidate.maxFailoverAttempts || 3))
    : 1;
  const cbEnabled = firstCandidate.circuitBreakerEnabled !== false;

  const attemptedIds: string[] = [];
  let lastError: unknown = null;
  let failoverReason: string | null = null;
  let cbStateRecorded: string | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const candidate = candidates[attempt]!;
    attemptedIds.push(candidate.credentialId);

    // 1. Check Circuit Breaker
    const cbTarget = `${candidate.providerSlug}:${candidate.credentialId}`;
    let isHalfOpenProbe = false;
    if (cbEnabled) {
      const cbStatus = await cache.getCircuitBreakerState(cbTarget);
      if (cbStatus.state === 'open') {
        cbStateRecorded = 'open';
        lastError = new GatewayError(
          503,
          'CIRCUIT_BREAKER_OPEN',
          `Circuit breaker is OPEN for provider credential '${candidate.credentialId}'.`,
        );
        failoverReason = 'circuit_breaker_open';
        logger.warn(
          { credentialId: candidate.credentialId, provider: candidate.providerSlug },
          'Circuit breaker OPEN; skipping candidate',
        );

        if (attempt < maxAttempts - 1) {
          const nextCandidate = candidates[attempt + 1]!;
          onFailover?.(candidate, nextCandidate, lastError, attempt);
          continue; // Try next candidate!
        } else {
          throw lastError;
        }
      } else if (cbStatus.state === 'half-open') {
        const canProbe = await cache.acquireHalfOpenProbeLock(cbTarget);
        if (!canProbe) {
          cbStateRecorded = 'half-open_locked';
          lastError = new GatewayError(
            503,
            'CIRCUIT_BREAKER_BUSY',
            'Circuit breaker is in half-open trial on another request.',
          );
          failoverReason = 'circuit_breaker_trial_busy';

          if (attempt < maxAttempts - 1) {
            const nextCandidate = candidates[attempt + 1]!;
            onFailover?.(candidate, nextCandidate, lastError, attempt);
            continue; // Try next candidate!
          } else {
            throw lastError;
          }
        }
        cbStateRecorded = 'half-open_trial';
        isHalfOpenProbe = true;
      } else {
        cbStateRecorded = 'closed';
      }
    }

    // 2. Check Client Abort
    if (abortSignal?.aborted) {
      if (isHalfOpenProbe) {
        await cache.releaseHalfOpenProbeLock(cbTarget);
      }
      throw new GatewayError(
        499,
        'CLIENT_DISCONNECTED',
        'Client disconnected before request completion.',
      );
    }

    // 3. Attempt Execution
    try {
      const result = await execute(candidate, attempt);

      // On successful completion, reset circuit breaker
      if (cbEnabled) {
        await cache.recordCircuitBreakerSuccess(cbTarget);
      }

      return {
        result,
        selectedCandidate: candidate,
        attemptCount: attempt + 1,
        retryCount: attempt,
        attemptedCredentialIds: attemptedIds,
        failoverReason,
        circuitBreakerStatus: cbStateRecorded,
      };
    } catch (err: unknown) {
      lastError = err;
      const retryable = isRetryableError(err);
      const isClientAborted = abortSignal?.aborted;

      // Record circuit breaker failure if retryable upstream error
      if (cbEnabled && retryable && !isClientAborted) {
        await cache.recordCircuitBreakerFailure(cbTarget, 3, 60, 30, isHalfOpenProbe);
      } else if (cbEnabled && isHalfOpenProbe) {
        // Non-retryable error or client abort during recovery probe: release probe lock
        await cache.releaseHalfOpenProbeLock(cbTarget);
      }

      const hasNext = attempt < maxAttempts - 1;
      if (!retryable || isClientAborted || !hasNext) {
        // Non-retryable error (e.g. 400 Bad Request, 401 Auth) or no candidates left -> abort
        throw err;
      }

      // Record failover reason
      failoverReason = err instanceof Error ? err.message : String(err);
      const nextCandidate = candidates[attempt + 1]!;
      onFailover?.(candidate, nextCandidate, err, attempt);
      logger.warn(
        {
          attempt,
          fromCredentialId: candidate.credentialId,
          toCredentialId: nextCandidate.credentialId,
          provider: candidate.providerSlug,
          reason: failoverReason,
        },
        'Failing over to next eligible candidate credential',
      );
    }
  }

  throw (
    lastError ??
    new GatewayError(
      502,
      'ALL_CANDIDATES_FAILED',
      'All eligible candidates failed during failover routing.',
    )
  );
}
