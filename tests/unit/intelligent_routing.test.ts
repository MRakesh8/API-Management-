import { describe, expect, it, vi } from 'vitest';
import { ProviderError } from '@nova/providers';
import { InMemoryRedisClient, NovaRedisCache } from '@nova/redis';
import { createLogger } from '@nova/observability';
import { isRetryableError, executeWithFailover } from '../../apps/gateway/src/pipeline/routingEngine.js';
import { applyWeightedRouting, type CandidateCredential } from '../../apps/gateway/src/pipeline/credentialSelector.js';

const mockLogger = createLogger({ service: 'unit-test-routing', level: 'silent' });

describe('Intelligent Routing & Failover Unit Tests', () => {
  describe('Error Classification (isRetryableError)', () => {
    it('classifies 429 Rate Limit as retryable', () => {
      const err = new ProviderError(429, 'rate_limit_exceeded', 'Rate limit exceeded');
      expect(isRetryableError(err)).toBe(true);
    });

    it('classifies 500 Internal Server Error as retryable', () => {
      const err = new ProviderError(500, 'server_error', 'Internal server error');
      expect(isRetryableError(err)).toBe(true);
    });

    it('classifies 502 Bad Gateway as retryable', () => {
      const err = new ProviderError(502, 'bad_gateway', 'Bad gateway');
      expect(isRetryableError(err)).toBe(true);
    });

    it('classifies 503 Service Unavailable as retryable', () => {
      const err = new ProviderError(503, 'service_unavailable', 'Service unavailable');
      expect(isRetryableError(err)).toBe(true);
    });

    it('classifies 504 Gateway Timeout as retryable', () => {
      const err = new ProviderError(504, 'timeout', 'Gateway timeout');
      expect(isRetryableError(err)).toBe(true);
    });

    it('classifies network connection errors (ECONNRESET, ETIMEDOUT, fetch failed) as retryable', () => {
      const connReset = new Error('read ECONNRESET');
      expect(isRetryableError(connReset)).toBe(true);

      const timeout = new Error('connect ETIMEDOUT 10.0.0.1:443');
      expect(isRetryableError(timeout)).toBe(true);

      const fetchFailed = new TypeError('fetch failed');
      expect(isRetryableError(fetchFailed)).toBe(true);
    });

    it('classifies 400 Bad Request as non-retryable', () => {
      const err = new ProviderError(400, 'invalid_request_error', 'Invalid prompt structure');
      expect(isRetryableError(err)).toBe(false);
    });

    it('classifies 401 Unauthorized / Invalid Key as non-retryable', () => {
      const err = new ProviderError(401, 'invalid_api_key', 'Incorrect API key provided');
      expect(isRetryableError(err)).toBe(false);
    });

    it('classifies 403 Forbidden as non-retryable', () => {
      const err = new ProviderError(403, 'permission_denied', 'Country or region not supported');
      expect(isRetryableError(err)).toBe(false);
    });

    it('classifies 404 Not Found as non-retryable', () => {
      const err = new ProviderError(404, 'model_not_found', 'Model not found');
      expect(isRetryableError(err)).toBe(false);
    });

    it('classifies client abort errors as non-retryable', () => {
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      expect(isRetryableError(abortErr)).toBe(false);
    });
  });

  describe('Circuit Breaker State Machine (NovaRedisCache)', () => {
    it('initial state is closed with 0 failures', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      const status = await cache.getCircuitBreakerState('target-1');
      expect(status.state).toBe('closed');
      expect(status.failureCount).toBe(0);
    });

    it('increments failures but remains closed below threshold (threshold = 3)', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      const res1 = await cache.recordCircuitBreakerFailure('target-1', 3, 30);
      expect(res1.state).toBe('closed');
      expect(res1.failureCount).toBe(1);

      let status = await cache.getCircuitBreakerState('target-1');
      expect(status.state).toBe('closed');
      expect(status.failureCount).toBe(1);

      const res2 = await cache.recordCircuitBreakerFailure('target-1', 3, 30);
      expect(res2.state).toBe('closed');
      expect(res2.failureCount).toBe(2);

      status = await cache.getCircuitBreakerState('target-1');
      expect(status.state).toBe('closed');
      expect(status.failureCount).toBe(2);
    });

    it('transitions to open when failure threshold is reached', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      await cache.recordCircuitBreakerFailure('target-2', 3, 30);
      await cache.recordCircuitBreakerFailure('target-2', 3, 30);
      const res3 = await cache.recordCircuitBreakerFailure('target-2', 3, 30);
      expect(res3.state).toBe('open');
      expect(res3.failureCount).toBe(3);

      const status = await cache.getCircuitBreakerState('target-2');
      expect(status.state).toBe('open');
    });

    it('allows a single half-open probe lock after cooldown expires', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      // Artificially simulate an open state with 0s cooldown
      await cache.recordCircuitBreakerFailure('target-3', 1, 60, 0);

      // Wait a tiny moment for 0s cooldown
      await new Promise((r) => setTimeout(r, 10));

      const status = await cache.getCircuitBreakerState('target-3');
      expect(status.state).toBe('half-open');

      // First probe acquires lock
      const acquired1 = await cache.acquireHalfOpenProbeLock('target-3', 5);
      expect(acquired1).toBe(true);

      // Second probe fails to acquire lock
      const acquired2 = await cache.acquireHalfOpenProbeLock('target-3', 5);
      expect(acquired2).toBe(false);
    });

    it('resets to closed and 0 failure count on success', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      await cache.recordCircuitBreakerFailure('target-4', 1, 30);
      let status = await cache.getCircuitBreakerState('target-4');
      expect(status.state).toBe('open');

      await cache.recordCircuitBreakerSuccess('target-4');
      status = await cache.getCircuitBreakerState('target-4');
      expect(status.state).toBe('closed');
      expect(status.failureCount).toBe(0);
    });

    it('immediately re-opens circuit breaker with full cooldown when half-open probe fails', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      // 1. Pre-trip circuit breaker with 0s cooldown to enter half-open immediately
      await cache.recordCircuitBreakerFailure('target-probe-fail', 1, 60, 0);
      await new Promise((r) => setTimeout(r, 10));

      let status = await cache.getCircuitBreakerState('target-probe-fail');
      expect(status.state).toBe('half-open');

      // 2. Probe acquires lock
      const acquired = await cache.acquireHalfOpenProbeLock('target-probe-fail', 15);
      expect(acquired).toBe(true);

      // 3. Probe fails: should immediately re-open with 30s cooldown and release lock
      const failRes = await cache.recordCircuitBreakerFailure('target-probe-fail', 3, 60, 30, true);
      expect(failRes.state).toBe('open');
      expect(failRes.failureCount).toBe(1);

      // Verify circuit is now OPEN
      status = await cache.getCircuitBreakerState('target-probe-fail');
      expect(status.state).toBe('open');

      // Verify half-open probe lock was cleaned up
      const lockKey = 'nova:cb:target-probe-fail:halfopen_lock';
      expect(await redis.get(lockKey)).toBeNull();
    });

    it('releases half-open probe lock when explicitly requested', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      await cache.acquireHalfOpenProbeLock('target-lock-release', 15);
      expect(await cache.acquireHalfOpenProbeLock('target-lock-release', 15)).toBe(false);

      await cache.releaseHalfOpenProbeLock('target-lock-release');
      expect(await cache.acquireHalfOpenProbeLock('target-lock-release', 15)).toBe(true);
    });
  });

  describe('executeWithFailover', () => {
    const mockCandidates: CandidateCredential[] = [
      {
        credentialId: 'cred-1',
        providerId: 'prov-openai',
        providerSlug: 'openai',
        label: 'OpenAI Primary',
        keyMask: 'sk-...1111',
        encryptedSecretPayload: 'enc-payload-1',
        secretVersion: 1,
        healthStatus: 'healthy',
        priorityTier: 1,
        weight: 100,
        groupId: 'grp-1',
        failoverEnabled: true,
        maxFailoverAttempts: 3,
        circuitBreakerEnabled: true,
      },
      {
        credentialId: 'cred-2',
        providerId: 'prov-openai',
        providerSlug: 'openai',
        label: 'OpenAI Backup',
        keyMask: 'sk-...2222',
        encryptedSecretPayload: 'enc-payload-2',
        secretVersion: 1,
        healthStatus: 'healthy',
        priorityTier: 2,
        weight: 50,
        groupId: 'grp-1',
        failoverEnabled: true,
        maxFailoverAttempts: 3,
        circuitBreakerEnabled: true,
      },
    ];

    it('executes successfully on primary candidate with 0 retries', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      const execute = vi.fn().mockResolvedValue('success-payload');

      const result = await executeWithFailover({
        candidates: mockCandidates,
        cache,
        logger: mockLogger,
        execute,
      });

      expect(result.result).toBe('success-payload');
      expect(result.selectedCandidate.credentialId).toBe('cred-1');
      expect(result.attemptCount).toBe(1);
      expect(result.attemptedCredentialIds).toEqual(['cred-1']);
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it('fails over to secondary candidate when primary fails with 500 server error', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      let callCount = 0;
      const execute = vi.fn().mockImplementation(async (cred: CandidateCredential) => {
        callCount++;
        if (cred.credentialId === 'cred-1') {
          throw new ProviderError(500, 'server_error', 'Internal server error');
        }
        return `recovered-by-${cred.credentialId}`;
      });

      const onFailover = vi.fn();

      const result = await executeWithFailover({
        candidates: mockCandidates,
        cache,
        logger: mockLogger,
        execute,
        onFailover,
      });

      expect(result.result).toBe('recovered-by-cred-2');
      expect(result.selectedCandidate.credentialId).toBe('cred-2');
      expect(result.attemptCount).toBe(2);
      expect(result.attemptedCredentialIds).toEqual(['cred-1', 'cred-2']);
      expect(result.failoverReason).toContain('Internal server error');
      expect(onFailover).toHaveBeenCalledTimes(1);
      expect(callCount).toBe(2);
    });

    it('fails immediately without failover when primary fails with non-retryable 400 Bad Request', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      const execute = vi.fn().mockRejectedValue(
        new ProviderError(400, 'invalid_request', 'Bad request: invalid schema'),
      );

      await expect(
        executeWithFailover({
          candidates: mockCandidates,
          cache,
          logger: mockLogger,
          execute,
        }),
      ).rejects.toThrow(ProviderError);

      expect(execute).toHaveBeenCalledTimes(1);
    });

    it('rethrows upstream error when all candidates fail with retryable errors', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      const execute = vi.fn().mockRejectedValue(
        new ProviderError(503, 'service_unavailable', 'Service unavailable'),
      );

      await expect(
        executeWithFailover({
          candidates: mockCandidates,
          cache,
          logger: mockLogger,
          execute,
        }),
      ).rejects.toThrow(ProviderError);

      expect(execute).toHaveBeenCalledTimes(2);
    });

    it('bypasses candidate whose circuit breaker is open', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      // Pre-trip circuit breaker for cred-1
      const cbTarget = `${mockCandidates[0].providerSlug}:${mockCandidates[0].credentialId}`;
      await cache.recordCircuitBreakerFailure(cbTarget, 1, 60);

      const execute = vi.fn().mockImplementation(async (cred: CandidateCredential) => {
        return `success-${cred.credentialId}`;
      });

      const result = await executeWithFailover({
        candidates: mockCandidates,
        cache,
        logger: mockLogger,
        execute,
      });

      // Should bypass cred-1 and run cred-2 directly
      expect(result.selectedCandidate.credentialId).toBe('cred-2');
      expect(result.attemptCount).toBe(2);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledWith(mockCandidates[1], 1);
    });

    it('handles half-open probe failure by immediately returning circuit to open', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      // Set cred-1 into half-open state
      const cbTarget = `${mockCandidates[0].providerSlug}:${mockCandidates[0].credentialId}`;
      await cache.recordCircuitBreakerFailure(cbTarget, 1, 60, 0);
      await new Promise((r) => setTimeout(r, 10));

      const statusBefore = await cache.getCircuitBreakerState(cbTarget);
      expect(statusBefore.state).toBe('half-open');

      // Execute: cred-1 half-open probe fails with 503, fails over to cred-2 which succeeds
      const execute = vi.fn().mockImplementation(async (cred: CandidateCredential) => {
        if (cred.credentialId === 'cred-1') {
          throw new ProviderError(503, 'service_unavailable', 'Upstream still unavailable');
        }
        return `success-from-${cred.credentialId}`;
      });

      const result = await executeWithFailover({
        candidates: mockCandidates,
        cache,
        logger: mockLogger,
        execute,
      });

      expect(result.result).toBe('success-from-cred-2');
      expect(result.attemptCount).toBe(2);

      // Circuit breaker for cred-1 must now be immediately OPEN
      const statusAfter = await cache.getCircuitBreakerState(cbTarget);
      expect(statusAfter.state).toBe('open');
    });

    it('releases half-open probe lock on non-retryable error during trial', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      const cbTarget = `${mockCandidates[0].providerSlug}:${mockCandidates[0].credentialId}`;
      await cache.recordCircuitBreakerFailure(cbTarget, 1, 60, 0);
      await new Promise((r) => setTimeout(r, 10));

      // Cred-1 throws 400 Bad Request during trial
      const execute = vi.fn().mockRejectedValue(
        new ProviderError(400, 'bad_request', 'Invalid prompt'),
      );

      await expect(
        executeWithFailover({
          candidates: mockCandidates,
          cache,
          logger: mockLogger,
          execute,
        }),
      ).rejects.toThrow(ProviderError);

      // Probe lock must be released so next request can probe
      const canProbeAgain = await cache.acquireHalfOpenProbeLock(cbTarget, 15);
      expect(canProbeAgain).toBe(true);
    });
  });

  describe('Proportional Weighted Routing (applyWeightedRouting)', () => {
    const candidateA: CandidateCredential = {
      credentialId: 'cred-a',
      groupId: 'grp-weighted',
      providerSlug: 'openai',
      encryptedSecret: 'enc-a',
      wrappedDek: 'dek-a',
      keyVersion: 1,
      healthStatus: 'healthy',
      healthLatencyMs: 50,
      priorityTier: 1,
      weight: 70,
      routingStrategy: 'weighted',
      failoverEnabled: true,
      maxFailoverAttempts: 3,
      circuitBreakerEnabled: true,
    };

    const candidateB: CandidateCredential = {
      credentialId: 'cred-b',
      groupId: 'grp-weighted',
      providerSlug: 'openai',
      encryptedSecret: 'enc-b',
      wrappedDek: 'dek-b',
      keyVersion: 1,
      healthStatus: 'healthy',
      healthLatencyMs: 50,
      priorityTier: 1,
      weight: 30,
      routingStrategy: 'weighted',
      failoverEnabled: true,
      maxFailoverAttempts: 3,
      circuitBreakerEnabled: true,
    };

    it('distributes selections proportionally according to weights (70/30 distribution over 1000 trials)', () => {
      let countA = 0;
      let countB = 0;
      const iterations = 1000;

      for (let i = 0; i < iterations; i++) {
        const ordered = applyWeightedRouting([candidateA, candidateB]);
        expect(ordered.length).toBe(2);
        if (ordered[0]!.credentialId === 'cred-a') {
          countA++;
        } else if (ordered[0]!.credentialId === 'cred-b') {
          countB++;
        }
      }

      const ratioA = countA / iterations;
      const ratioB = countB / iterations;

      // Expect 70% +/- 6% statistical margin (between 0.64 and 0.76)
      expect(ratioA).toBeGreaterThanOrEqual(0.64);
      expect(ratioA).toBeLessThanOrEqual(0.76);
      expect(ratioB).toBeGreaterThanOrEqual(0.24);
      expect(ratioB).toBeLessThanOrEqual(0.36);
      expect(countA + countB).toBe(iterations);
    });

    it('preserves deterministic priority order for non-weighted routing strategies', () => {
      const priorityCandidates: CandidateCredential[] = [
        { ...candidateA, routingStrategy: 'health_priority', weight: 10 },
        { ...candidateB, routingStrategy: 'health_priority', weight: 90 },
      ];

      for (let i = 0; i < 50; i++) {
        const result = applyWeightedRouting(priorityCandidates);
        expect(result[0]!.credentialId).toBe('cred-a');
        expect(result[1]!.credentialId).toBe('cred-b');
      }

      const latencyCandidates: CandidateCredential[] = [
        { ...candidateA, routingStrategy: 'latency_optimized', weight: 10 },
        { ...candidateB, routingStrategy: 'latency_optimized', weight: 90 },
      ];

      for (let i = 0; i < 50; i++) {
        const result = applyWeightedRouting(latencyCandidates);
        expect(result[0]!.credentialId).toBe('cred-a');
        expect(result[1]!.credentialId).toBe('cred-b');
      }
    });

    it('safely handles zero and negative weights without errors, placing them at tail', () => {
      const candidateZero: CandidateCredential = {
        ...candidateA,
        credentialId: 'cred-zero',
        weight: 0,
      };
      const candidateNegative: CandidateCredential = {
        ...candidateA,
        credentialId: 'cred-negative',
        weight: -20,
      };
      const candidatePositive: CandidateCredential = {
        ...candidateB,
        credentialId: 'cred-positive',
        weight: 100,
      };

      for (let i = 0; i < 50; i++) {
        const result = applyWeightedRouting([candidateZero, candidateNegative, candidatePositive]);
        expect(result.length).toBe(3);
        // Positive weight credential must ALWAYS be first
        expect(result[0]!.credentialId).toBe('cred-positive');
        // Zero and negative weight credentials placed at tail for failover only
        const tailIds = [result[1]!.credentialId, result[2]!.credentialId];
        expect(tailIds).toContain('cred-zero');
        expect(tailIds).toContain('cred-negative');
      }
    });

    it('preserves health tiers: healthy credentials are prioritized over degraded regardless of weight', () => {
      const healthyLowWeight: CandidateCredential = {
        ...candidateA,
        credentialId: 'cred-healthy-low',
        healthStatus: 'healthy',
        weight: 10,
      };
      const degradedHighWeight: CandidateCredential = {
        ...candidateB,
        credentialId: 'cred-degraded-high',
        healthStatus: 'degraded',
        weight: 900,
      };

      for (let i = 0; i < 50; i++) {
        const result = applyWeightedRouting([healthyLowWeight, degradedHighWeight]);
        expect(result.length).toBe(2);
        // Healthy candidate must always be chosen first before degraded
        expect(result[0]!.credentialId).toBe('cred-healthy-low');
        expect(result[1]!.credentialId).toBe('cred-degraded-high');
      }
    });
  });
});
