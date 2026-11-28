import { describe, expect, it, vi } from 'vitest';
import {
  GeminiProviderDriver,
  GroqProviderDriver,
  OpenAiProviderDriver,
  type FailureClassification,
  type HealthStatus,
} from '@nova/providers';
import { InMemoryRedisClient, NovaRedisCache } from '@nova/redis';

describe('Phase 4 Provider Health Monitoring Unit Suite', () => {
  describe('Provider Health State Transition Rules', () => {
    function computeNextHealthState(input: {
      currentStatus: HealthStatus;
      credentialStatus: 'active' | 'disabled';
      consecutiveFailures: number;
      probeSuccess: boolean;
      latencyMs: number;
      failureClassification?: FailureClassification | null;
    }): {
      nextStatus: HealthStatus;
      nextFailures: number;
    } {
      if (input.credentialStatus === 'disabled') {
        return { nextStatus: 'disabled', nextFailures: input.consecutiveFailures };
      }

      if (input.probeSuccess) {
        return {
          nextStatus: input.latencyMs > 4000 ? 'degraded' : 'healthy',
          nextFailures: 0,
        };
      }

      const nextFailures = input.consecutiveFailures + 1;
      if (
        input.failureClassification === 'auth_failure' ||
        input.failureClassification === 'invalid_key'
      ) {
        return { nextStatus: 'unhealthy', nextFailures };
      }
      if (input.failureClassification === 'rate_limit') {
        return { nextStatus: 'degraded', nextFailures };
      }
      if (nextFailures >= 3) {
        return { nextStatus: 'unhealthy', nextFailures };
      }
      return { nextStatus: 'degraded', nextFailures };
    }

    it('transitions unknown state to healthy on successful probe with low latency', () => {
      const res = computeNextHealthState({
        currentStatus: 'unknown',
        credentialStatus: 'active',
        consecutiveFailures: 0,
        probeSuccess: true,
        latencyMs: 150,
      });
      expect(res.nextStatus).toBe('healthy');
      expect(res.nextFailures).toBe(0);
    });

    it('transitions unknown state to degraded on successful probe with elevated latency (>4000ms)', () => {
      const res = computeNextHealthState({
        currentStatus: 'unknown',
        credentialStatus: 'active',
        consecutiveFailures: 0,
        probeSuccess: true,
        latencyMs: 4500,
      });
      expect(res.nextStatus).toBe('degraded');
      expect(res.nextFailures).toBe(0);
    });

    it('transitions immediately to unhealthy on authentication failure', () => {
      const res = computeNextHealthState({
        currentStatus: 'healthy',
        credentialStatus: 'active',
        consecutiveFailures: 0,
        probeSuccess: false,
        latencyMs: 120,
        failureClassification: 'auth_failure',
      });
      expect(res.nextStatus).toBe('unhealthy');
      expect(res.nextFailures).toBe(1);
    });

    it('transitions immediately to unhealthy on invalid_key failure', () => {
      const res = computeNextHealthState({
        currentStatus: 'healthy',
        credentialStatus: 'active',
        consecutiveFailures: 0,
        probeSuccess: false,
        latencyMs: 100,
        failureClassification: 'invalid_key',
      });
      expect(res.nextStatus).toBe('unhealthy');
      expect(res.nextFailures).toBe(1);
    });

    it('transitions to degraded on rate limit (HTTP 429)', () => {
      const res = computeNextHealthState({
        currentStatus: 'healthy',
        credentialStatus: 'active',
        consecutiveFailures: 0,
        probeSuccess: false,
        latencyMs: 80,
        failureClassification: 'rate_limit',
      });
      expect(res.nextStatus).toBe('degraded');
      expect(res.nextFailures).toBe(1);
    });

    it('transitions to degraded on 1st transient timeout', () => {
      const res = computeNextHealthState({
        currentStatus: 'healthy',
        credentialStatus: 'active',
        consecutiveFailures: 0,
        probeSuccess: false,
        latencyMs: 8000,
        failureClassification: 'timeout',
      });
      expect(res.nextStatus).toBe('degraded');
      expect(res.nextFailures).toBe(1);
    });

    it('transitions from degraded to unhealthy on 3rd consecutive failure', () => {
      const step1 = computeNextHealthState({
        currentStatus: 'healthy',
        credentialStatus: 'active',
        consecutiveFailures: 0,
        probeSuccess: false,
        latencyMs: 8000,
        failureClassification: 'provider_outage',
      });
      expect(step1.nextStatus).toBe('degraded');
      expect(step1.nextFailures).toBe(1);

      const step2 = computeNextHealthState({
        currentStatus: step1.nextStatus,
        credentialStatus: 'active',
        consecutiveFailures: step1.nextFailures,
        probeSuccess: false,
        latencyMs: 8000,
        failureClassification: 'network_failure',
      });
      expect(step2.nextStatus).toBe('degraded');
      expect(step2.nextFailures).toBe(2);

      const step3 = computeNextHealthState({
        currentStatus: step2.nextStatus,
        credentialStatus: 'active',
        consecutiveFailures: step2.nextFailures,
        probeSuccess: false,
        latencyMs: 8000,
        failureClassification: 'timeout',
      });
      expect(step3.nextStatus).toBe('unhealthy');
      expect(step3.nextFailures).toBe(3);
    });

    it('recovers from unhealthy to healthy upon successful probe', () => {
      const res = computeNextHealthState({
        currentStatus: 'unhealthy',
        credentialStatus: 'active',
        consecutiveFailures: 5,
        probeSuccess: true,
        latencyMs: 200,
      });
      expect(res.nextStatus).toBe('healthy');
      expect(res.nextFailures).toBe(0);
    });

    it('enforces disabled health status when credential status is disabled', () => {
      const res = computeNextHealthState({
        currentStatus: 'healthy',
        credentialStatus: 'disabled',
        consecutiveFailures: 0,
        probeSuccess: true,
        latencyMs: 150,
      });
      expect(res.nextStatus).toBe('disabled');
    });
  });

  describe('Google Gemini Health Check Driver', () => {
    const driver = new GeminiProviderDriver();
    const publicLookup = async () => [{ address: '142.250.190.46', family: 4 }];

    it('returns healthy status on HTTP 200', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ models: [{ name: 'models/gemini-1.5-flash' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const res = await driver.checkHealth('AIzaSy-test-valid-key', {
        fetchImpl: mockFetch as unknown as typeof fetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('healthy');
      expect(res.httpStatus).toBe(200);
      expect(res.failureClassification).toBeNull();
      expect(res.errorMessage).toBeNull();
      expect(res.latencyMs).toBeGreaterThanOrEqual(0);
    });

    it('classifies HTTP 400 with API_KEY_INVALID as unhealthy auth_failure', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
      );

      const res = await driver.checkHealth('AIzaSy-bad-key', {
        fetchImpl: mockFetch as unknown as typeof fetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('unhealthy');
      expect(res.httpStatus).toBe(400);
      expect(res.failureClassification).toBe('auth_failure');
      expect(res.errorMessage).toContain('authentication failed');
    });

    it('classifies HTTP 429 as degraded rate_limit', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 429, message: 'Resource exhausted.' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const res = await driver.checkHealth('AIzaSy-rate-limited-key', {
        fetchImpl: mockFetch as unknown as typeof fetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('degraded');
      expect(res.httpStatus).toBe(429);
      expect(res.failureClassification).toBe('rate_limit');
    });

    it('classifies HTTP 503 as degraded provider_outage', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response('Service Unavailable', { status: 503 }),
      );

      const res = await driver.checkHealth('AIzaSy-valid-key', {
        fetchImpl: mockFetch as unknown as typeof fetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('degraded');
      expect(res.httpStatus).toBe(503);
      expect(res.failureClassification).toBe('provider_outage');
    });

    it('classifies timeout error as degraded timeout', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'));

      const res = await driver.checkHealth('AIzaSy-valid-key', {
        fetchImpl: mockFetch as unknown as typeof fetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('degraded');
      expect(res.failureClassification).toBe('timeout');
      expect(res.errorMessage).toContain('timed out');
    });

    it('classifies network connection failure as degraded network_failure', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new TypeError('fetch failed: connect ECONNREFUSED'));

      const res = await driver.checkHealth('AIzaSy-valid-key', {
        fetchImpl: mockFetch as unknown as typeof fetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('degraded');
      expect(res.failureClassification).toBe('network_failure');
    });
  });

  describe('OpenAI Health Check Driver', () => {
    const driver = new OpenAiProviderDriver();
    const publicLookup = async () => [{ address: '142.250.190.46', family: 4 }];

    it('returns healthy status on HTTP 200', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ data: [{ id: 'gpt-4o' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const res = await driver.checkHealth('sk-test-valid-key', {
        fetchImpl: mockFetch as unknown as typeof fetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('healthy');
      expect(res.httpStatus).toBe(200);
      expect(res.failureClassification).toBeNull();
    });

    it('classifies HTTP 401 as unhealthy auth_failure', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'Incorrect API key provided' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const res = await driver.checkHealth('sk-test-invalid-key', {
        fetchImpl: mockFetch as unknown as typeof fetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('unhealthy');
      expect(res.httpStatus).toBe(401);
      expect(res.failureClassification).toBe('auth_failure');
    });

    it('classifies HTTP 429 as degraded rate_limit', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'Rate limit reached' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const res = await driver.checkHealth('sk-test-throttled-key', {
        fetchImpl: mockFetch as unknown as typeof fetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('degraded');
      expect(res.httpStatus).toBe(429);
      expect(res.failureClassification).toBe('rate_limit');
    });
  });

  describe('Groq Health Check Driver', () => {
    const driver = new GroqProviderDriver();
    const publicLookup = async () => [{ address: '142.250.190.46', family: 4 }];

    it('returns healthy status on HTTP 200', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ data: [{ id: 'llama-3.3-70b-versatile' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const res = await driver.checkHealth('gsk-test-valid-key', {
        fetchImpl: mockFetch as unknown as typeof fetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('healthy');
      expect(res.httpStatus).toBe(200);
      expect(res.failureClassification).toBeNull();
    });

    it('classifies HTTP 401 as unhealthy auth_failure', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const res = await driver.checkHealth('gsk-bad-key', {
        fetchImpl: mockFetch as unknown as typeof fetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('unhealthy');
      expect(res.httpStatus).toBe(401);
      expect(res.failureClassification).toBe('auth_failure');
    });
  });

  describe('Concurrency & Duplicate Check Locks (Redis)', () => {
    it('enforces single concurrent health check per credential and releases cleanly', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);
      const credId = 'test-cred-uuid-1';

      // 1. First lock acquire succeeds
      const lock1 = await cache.acquireHealthCheckLock(credId, 10);
      expect(lock1).toBe(true);

      // 2. Second concurrent lock acquire fails
      const lock2 = await cache.acquireHealthCheckLock(credId, 10);
      expect(lock2).toBe(false);

      // 3. Release lock
      await cache.releaseHealthCheckLock(credId);

      // 4. Subsequent acquire succeeds
      const lock3 = await cache.acquireHealthCheckLock(credId, 10);
      expect(lock3).toBe(true);
    });

    it('enforces single concurrent scheduler tick via distributed lock', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);

      const lock1 = await cache.acquireSchedulerLock(30);
      expect(lock1).toBe(true);

      const lock2 = await cache.acquireSchedulerLock(30);
      expect(lock2).toBe(false);
    });

    it('caches and retrieves credential health data', async () => {
      const redis = new InMemoryRedisClient();
      const cache = new NovaRedisCache(redis);
      const credId = 'test-cred-uuid-2';

      await cache.setCachedCredentialHealth(credId, {
        status: 'healthy',
        latencyMs: 142,
        checkedAt: '2026-11-26T10:00:00.000Z',
      });

      const cached = await cache.getCachedCredentialHealth(credId);
      expect(cached).not.toBeNull();
      expect(cached?.['status']).toBe('healthy');
      expect(cached?.['latencyMs']).toBe(142);
    });
  });
});
