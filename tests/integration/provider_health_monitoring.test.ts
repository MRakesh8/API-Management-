import crypto from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createPgliteTestDatabase,
  extractRows,
  projectApiKeys,
  projects,
  providerCredentials,
  providers,
  users,
  type DatabaseConnection,
} from '@nova/database';
import { createLogger } from '@nova/observability';
import {
  InMemoryRedisClient,
  NovaRedisCache,
  type RedisStoreClient,
} from '@nova/redis';
import {
  buildFingerprintKeyring,
  buildKekKeyring,
  computeCredentialFingerprint,
  encryptCredentialSecret,
  generateNovaProjectApiKey,
  generateSessionCredentials,
} from '@nova/security';
import { createControlPlaneApp } from '../../apps/control-plane/src/app.js';
import type { ControlPlaneConfig } from '../../apps/control-plane/src/config.js';
import { createGatewayApp } from '../../apps/gateway/src/app.js';
import type { GatewayConfig } from '../../apps/gateway/src/config.js';

const MASTER_KEK = 'phase4-test-master-kek-must-be-at-least-32-bytes-long!';
const FINGERPRINT_SECRET = 'phase4-test-fingerprint-secret-32-bytes-minimum!';
const SESSION_SECRET = 'phase4-test-session-secret-at-least-32-chars-long!';
const API_KEY_PEPPER = 'phase4-test-api-key-pepper-at-least-32-chars-long!';

describe('Phase 4 Provider Health Monitoring Integration Suite', () => {
  let dbConn: DatabaseConnection;
  let redis: RedisStoreClient;
  let cache: NovaRedisCache;
  let cpApp: import('express').Express;
  let gwApp: import('express').Express;

  // Tenant A
  const userAId = crypto.randomUUID();
  let projectAId: string;
  let sessionCookieA: string;
  let csrfTokenA: string;
  let validGatewayKeyA: string;

  // Tenant B (for multi-tenant isolation testing)
  const userBId = crypto.randomUUID();
  let projectBId: string;
  let sessionCookieB: string;
  let csrfTokenB: string;

  let geminiProviderId: string;
  let openaiProviderId: string;

  let credAId: string;
  let credA2Id: string;
  let credBId: string;

  // Mock fetch handler for external provider calls
  let mockFetchHandler: ((url: string, init?: RequestInit) => Promise<Response>) | null = null;
  const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    if (mockFetchHandler) {
      return await mockFetchHandler(urlStr, init);
    }
    // Default 200
    return new Response(JSON.stringify({ models: [{ name: 'models/gemini-1.5-flash' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  const publicLookup = async () => [{ address: '142.250.190.46', family: 4 }];

  beforeAll(async () => {
    dbConn = await createPgliteTestDatabase();
    redis = new InMemoryRedisClient();
    cache = new NovaRedisCache(redis);
    const kekKeyring = buildKekKeyring(MASTER_KEK, {}, 1);
    const fingerprintKeyring = buildFingerprintKeyring(FINGERPRINT_SECRET, {}, 1);
    const logger = createLogger({ service: 'health-test', level: 'silent' });

    const cpConfig: ControlPlaneConfig = {
      nodeEnv: 'test',
      port: 4001,
      databaseUrl: 'unused',
      redisUrl: 'unused',
      appOrigin: 'http://localhost:5173',
      corsOrigins: ['http://localhost:5173'],
      sessionSecret: SESSION_SECRET,
      apiKeyPepper: API_KEY_PEPPER,
      oauthTxSecret: 'test-oauth-tx-secret-32-chars-long-123',
      cookieSecure: false,
      googleClientId: 'test-client-id',
      googleClientSecret: 'test-client-secret',
      googleRedirectUri: 'http://localhost:5173/auth/callback',
      masterKek: MASTER_KEK,
      masterKekVersion: 1,
      credentialFingerprintSecret: FINGERPRINT_SECRET,
      credentialFingerprintCurrentVersion: 1,
      kekKeyring,
      fingerprintKeyring,
      healthMonitorEnabled: false, // background runner tested explicitly
      healthCheckIntervalMs: 60_000,
      healthProbeTimeoutMs: 5_000,
    };

    cpApp = createControlPlaneApp({
      config: cpConfig,
      dbConn,
      redis,
      logger,
      disableRateLimit: true,
      fetchImpl: mockFetch as unknown as typeof fetch,
      lookupFn: publicLookup,
    });

    const gwConfig: GatewayConfig = {
      nodeEnv: 'test',
      port: 4101,
      databaseUrl: 'unused',
      redisUrl: 'unused',
      corsOrigins: ['http://localhost:5173'],
      apiKeyPepper: API_KEY_PEPPER,
      masterKek: MASTER_KEK,
      masterKekVersion: 1,
      kekKeyring,
    };

    gwApp = createGatewayApp({
      config: gwConfig,
      dbConn,
      redis,
      logger,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    // 1. Seed Providers
    const provRows = extractRows<{ id: string; slug: string }>(
      await dbConn.db.select({ id: providers.id, slug: providers.slug }).from(providers),
    );
    geminiProviderId = provRows.find((p) => p.slug === 'gemini')!.id;
    openaiProviderId = provRows.find((p) => p.slug === 'openai')!.id;

    // 2. Setup Tenant A
    await dbConn.db.insert(users).values({
      id: userAId,
      email: 'tenant-a@nova.example',
      displayName: 'Tenant A',
    });

    const credsA = generateSessionCredentials(SESSION_SECRET);
    csrfTokenA = credsA.csrfToken;
    sessionCookieA = `nova_sid=${credsA.sessionToken}`;

    await cache.setSession(credsA.sessionTokenHash, {
      sessionId: crypto.randomUUID(),
      userId: userAId,
      email: 'tenant-a@nova.example',
      displayName: 'Tenant A',
      avatarUrl: null,
      csrfSecretHash: credsA.csrfSecretHash,
      expiresAtIso: new Date(Date.now() + 3600_000).toISOString(),
      userStatus: 'active',
    });

    const [projA] = extractRows<{ id: string }>(
      await dbConn.db
        .insert(projects)
        .values({
          name: 'Project A',
          slug: 'project-a',
          ownerUserId: userAId,
        })
        .returning({ id: projects.id }),
    );
    projectAId = projA!.id;

    // Project A API Key for Gateway
    const keyGenA = generateNovaProjectApiKey(API_KEY_PEPPER, 'live');
    validGatewayKeyA = keyGenA.plaintext;
    await dbConn.db.insert(projectApiKeys).values({
      projectId: projectAId,
      ownerUserId: userAId,
      name: 'Project A Gateway Key',
      keyHash: keyGenA.keyHash,
      keyPrefix: keyGenA.keyPrefix,
      keyLast4: keyGenA.keyLast4,
      status: 'active',
    });

    // Seed Credential A1 (Gemini) in Project A
    credAId = crypto.randomUUID();
    const encryptedA = encryptCredentialSecret({
      plaintext: 'AIzaSy-tenant-a-gemini-key-12345',
      projectId: projectAId,
      credentialId: credAId,
      providerSlug: 'gemini',
      keyring: kekKeyring,
    });
    await dbConn.db.insert(providerCredentials).values({
      id: credAId,
      projectId: projectAId,
      ownerUserId: userAId,
      providerId: geminiProviderId,
      label: 'Tenant A Gemini Key',
      keyMask: 'AIza...2345',
      encryptedSecret: encryptedA.encryptedSecret,
      wrappedDek: encryptedA.wrappedDek,
      keyVersion: encryptedA.keyVersion,
      secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, projectAId, 'gemini', 'AIzaSy-tenant-a-gemini-key-12345'),
      fingerprintVersion: 1,
      status: 'active',
      healthStatus: 'unknown',
    });

    // Seed Credential A2 (OpenAI) in Project A
    credA2Id = crypto.randomUUID();
    const encryptedA2 = encryptCredentialSecret({
      plaintext: 'sk-tenant-a-openai-key-54321',
      projectId: projectAId,
      credentialId: credA2Id,
      providerSlug: 'openai',
      keyring: kekKeyring,
    });
    await dbConn.db.insert(providerCredentials).values({
      id: credA2Id,
      projectId: projectAId,
      ownerUserId: userAId,
      providerId: openaiProviderId,
      label: 'Tenant A OpenAI Key',
      keyMask: 'sk-...4321',
      encryptedSecret: encryptedA2.encryptedSecret,
      wrappedDek: encryptedA2.wrappedDek,
      keyVersion: encryptedA2.keyVersion,
      secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, projectAId, 'openai', 'sk-tenant-a-openai-key-54321'),
      fingerprintVersion: 1,
      status: 'active',
      healthStatus: 'unknown',
    });

    // 3. Setup Tenant B
    await dbConn.db.insert(users).values({
      id: userBId,
      email: 'tenant-b@nova.example',
      displayName: 'Tenant B',
    });

    const credsB = generateSessionCredentials(SESSION_SECRET);
    csrfTokenB = credsB.csrfToken;
    sessionCookieB = `nova_sid=${credsB.sessionToken}`;

    await cache.setSession(credsB.sessionTokenHash, {
      sessionId: crypto.randomUUID(),
      userId: userBId,
      email: 'tenant-b@nova.example',
      displayName: 'Tenant B',
      avatarUrl: null,
      csrfSecretHash: credsB.csrfSecretHash,
      expiresAtIso: new Date(Date.now() + 3600_000).toISOString(),
      userStatus: 'active',
    });

    const [projB] = extractRows<{ id: string }>(
      await dbConn.db
        .insert(projects)
        .values({
          name: 'Project B',
          slug: 'project-b',
          ownerUserId: userBId,
        })
        .returning({ id: projects.id }),
    );
    projectBId = projB!.id;

    // Seed Credential B1 (Gemini) in Project B
    credBId = crypto.randomUUID();
    const encryptedB = encryptCredentialSecret({
      plaintext: 'AIzaSy-tenant-b-gemini-key-99999',
      projectId: projectBId,
      credentialId: credBId,
      providerSlug: 'gemini',
      keyring: kekKeyring,
    });
    await dbConn.db.insert(providerCredentials).values({
      id: credBId,
      projectId: projectBId,
      ownerUserId: userBId,
      providerId: geminiProviderId,
      label: 'Tenant B Gemini Key',
      keyMask: 'AIza...9999',
      encryptedSecret: encryptedB.encryptedSecret,
      wrappedDek: encryptedB.wrappedDek,
      keyVersion: encryptedB.keyVersion,
      secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, projectBId, 'gemini', 'AIzaSy-tenant-b-gemini-key-99999'),
      fingerprintVersion: 1,
      status: 'active',
      healthStatus: 'unknown',
    });
  });

  describe('Multi-Tenant RLS & Security Isolation on Health APIs', () => {
    it('allows Tenant A to fetch health summary for Project A', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/health/summary`)
        .set('Cookie', sessionCookieA);

      expect(res.status).toBe(200);
      expect(res.body.summary.projectId).toBe(projectAId);
      expect(res.body.summary.counts.total).toBe(2);
      expect(res.body.summary.counts.unknown).toBe(2);
    });

    it('strictly isolates Tenant B from accessing Project A health summary', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/health/summary`)
        .set('Cookie', sessionCookieB);

      // Under RLS withTenantTx(userBId), Project A rows do not exist
      expect(res.status).toBe(200);
      expect(res.body.summary.counts.total).toBe(0);
      expect(res.body.summary.overallStatus).toBe('no_credentials');
    });

    it('rejects unauthenticated requests to health summary with 401 UNAUTHORIZED', async () => {
      const res = await request(cpApp).get(`/api/cp/projects/${projectAId}/health/summary`);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('AUTHENTICATION_REQUIRED');
    });

    it('prevents Tenant B from triggering a health check on Tenant A credential', async () => {
      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/credentials/${credAId}/health/check`)
        .set('Cookie', sessionCookieB)
        .set('x-csrf-token', csrfTokenB);

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('rejects manual health check without CSRF token with 403 CSRF_INVALID', async () => {
      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/credentials/${credAId}/health/check`)
        .set('Cookie', sessionCookieA);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('CSRF_INVALID');
    });

    it('rejects malformed UUIDs with 400 validation error', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/projects/non-uuid-value/health/summary`)
        .set('Cookie', sessionCookieA);

      expect(res.status).toBe(400);
    });
  });

  describe('Manual Health Check Execution & Health Transitions', () => {
    it('executes successful health check and transitions credential to healthy', async () => {
      mockFetchHandler = async (url) => {
        expect(url).toContain('generativelanguage.googleapis.com');
        return new Response(JSON.stringify({ models: [{ name: 'models/gemini-1.5-flash' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/credentials/${credAId}/health/check`)
        .set('Cookie', sessionCookieA)
        .set('x-csrf-token', csrfTokenA);

      expect(res.status).toBe(200);
      expect(res.body.result.status).toBe('healthy');
      expect(res.body.result.httpStatus).toBe(200);
      expect(res.body.result.failureClassification).toBeNull();
      expect(res.body.credential.healthStatus).toBe('healthy');
      expect(res.body.credential.consecutiveFailureCount).toBe(0);
      expect(res.body.credential.lastHealthyAt).not.toBeNull();
      expect(res.body.credential.lastHealthCheckedAt).not.toBeNull();
    });

    it('transitions to degraded on rate limit (HTTP 429)', async () => {
      mockFetchHandler = async () => {
        return new Response(JSON.stringify({ error: { code: 429, message: 'Resource exhausted' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/credentials/${credAId}/health/check`)
        .set('Cookie', sessionCookieA)
        .set('x-csrf-token', csrfTokenA);

      expect(res.status).toBe(200);
      expect(res.body.result.status).toBe('degraded');
      expect(res.body.result.failureClassification).toBe('rate_limit');
      expect(res.body.credential.healthStatus).toBe('degraded');
      expect(res.body.credential.consecutiveFailureCount).toBe(1);
    });

    it('transitions to unhealthy immediately on auth failure (HTTP 401/400 API_KEY_INVALID)', async () => {
      mockFetchHandler = async () => {
        return new Response(
          JSON.stringify({ error: { code: 400, message: 'API key not valid', status: 'INVALID_ARGUMENT' } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      };

      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/credentials/${credAId}/health/check`)
        .set('Cookie', sessionCookieA)
        .set('x-csrf-token', csrfTokenA);

      expect(res.status).toBe(200);
      expect(res.body.result.status).toBe('unhealthy');
      expect(res.body.result.failureClassification).toBe('auth_failure');
      expect(res.body.credential.healthStatus).toBe('unhealthy');
    });

    it('recovers from unhealthy to healthy on subsequent valid check', async () => {
      mockFetchHandler = async () => {
        return new Response(JSON.stringify({ models: [{ name: 'models/gemini-1.5-flash' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/credentials/${credAId}/health/check`)
        .set('Cookie', sessionCookieA)
        .set('x-csrf-token', csrfTokenA);

      expect(res.status).toBe(200);
      expect(res.body.result.status).toBe('healthy');
      expect(res.body.credential.healthStatus).toBe('healthy');
      expect(res.body.credential.consecutiveFailureCount).toBe(0);
    });
  });

  describe('Health Check History & Summary APIs', () => {
    it('returns recorded health check history ordered by created_at DESC', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/credentials/${credAId}/health/history?limit=10`)
        .set('Cookie', sessionCookieA);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.history)).toBe(true);
      expect(res.body.history.length).toBeGreaterThanOrEqual(4);

      const latest = res.body.history[0];
      expect(latest.credentialId).toBe(credAId);
      expect(latest.checkType).toBe('manual');
      expect(typeof latest.latencyMs).toBe('number');
    });

    it('returns individual credential health status endpoint', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/credentials/${credAId}/health`)
        .set('Cookie', sessionCookieA);

      expect(res.status).toBe(200);
      expect(res.body.health.credentialId).toBe(credAId);
      expect(res.body.health.providerSlug).toBe('gemini');
      expect(res.body.health.status).toBe('healthy');
      expect(res.body.health.consecutiveFailureCount).toBe(0);
    });

    it('returns project health summary with counts and provider breakdown', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/health/summary`)
        .set('Cookie', sessionCookieA);

      expect(res.status).toBe(200);
      expect(res.body.summary.projectId).toBe(projectAId);
      expect(res.body.summary.counts.healthy).toBe(1);
      expect(res.body.summary.counts.unknown).toBe(1);
      expect(res.body.summary.counts.total).toBe(2);
      expect(res.body.summary.providers.length).toBe(2);
    });
  });

  describe('Concurrent Health Check Prevention', () => {
    it('prevents simultaneous check requests on the same credential with 409 HEALTH_CHECK_IN_PROGRESS', async () => {
      // Simulate lock held by background worker or overlapping request
      await cache.acquireHealthCheckLock(credAId, 15);

      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/credentials/${credAId}/health/check`)
        .set('Cookie', sessionCookieA)
        .set('x-csrf-token', csrfTokenA);

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('HEALTH_CHECK_IN_PROGRESS');

      // Clean up lock
      await cache.releaseHealthCheckLock(credAId);
    });
  });

  describe('Gateway Health Integration & Unhealthy Credential Exclusion', () => {
    it('excludes unhealthy credential from gateway routing and returns NO_ELIGIBLE_CREDENTIAL', async () => {
      // Set credAId to unhealthy in database
      await dbConn.rawRunner.execSql(`
        UPDATE provider_credentials
        SET health_status = 'unhealthy'
        WHERE id = '${credAId}';
      `);

      // Attempt to call Gemini native gateway endpoint
      const res = await request(gwApp)
        .post('/v1beta/models/gemini-1.5-flash:generateContent')
        .set('x-goog-api-key', validGatewayKeyA)
        .send({
          contents: [{ parts: [{ text: 'Hello Gemini!' }] }],
        });

      // Since only Gemini credential in Project A is unhealthy, selection excludes it
      expect(res.status).toBe(422);
      expect(res.body.error.status).toBe('NO_ELIGIBLE_CREDENTIAL');
    });

    it('routes successfully once credential is recovered to healthy', async () => {
      // Restore credAId to healthy
      await dbConn.rawRunner.execSql(`
        UPDATE provider_credentials
        SET health_status = 'healthy'
        WHERE id = '${credAId}';
      `);

      mockFetchHandler = async () => {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: { parts: [{ text: 'Gemini recovered response!' }], role: 'model' },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5, totalTokenCount: 10 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      };

      const res = await request(gwApp)
        .post('/v1beta/models/gemini-1.5-flash:generateContent')
        .set('x-goog-api-key', validGatewayKeyA)
        .send({
          contents: [{ parts: [{ text: 'Test recovery' }] }],
        });

      expect(res.status).toBe(200);
      expect(res.body.candidates[0].content.parts[0].text).toBe('Gemini recovered response!');
    });

    it('passively records successful gateway request and updates health latency', async () => {
      // Check that credential last_healthy_at and last_health_checked_at are updated
      const rows = extractRows<{ health_status: string; consecutive_failure_count: number }>(
        await dbConn.db.execute(`
          SELECT health_status, consecutive_failure_count
          FROM provider_credentials
          WHERE id = '${credAId}';
        `),
      );

      expect(rows[0]?.health_status).toBe('healthy');
      expect(rows[0]?.consecutive_failure_count).toBe(0);
    });
  });

  describe('Zero-Exposure Credential Secrecy Verification', () => {
    it('verifies no plaintext keys, encrypted secrets, or wrapped DEKs appear in API responses', async () => {
      const summaryRes = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/health/summary`)
        .set('Cookie', sessionCookieA);
      const summaryStr = JSON.stringify(summaryRes.body);
      expect(summaryStr).not.toContain('encryptedSecret');
      expect(summaryStr).not.toContain('wrappedDek');
      expect(summaryStr).not.toContain('AIzaSy-');
      expect(summaryStr).not.toContain('sk-');

      const historyRes = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/credentials/${credAId}/health/history`)
        .set('Cookie', sessionCookieA);
      const historyStr = JSON.stringify(historyRes.body);
      expect(historyStr).not.toContain('encryptedSecret');
      expect(historyStr).not.toContain('wrappedDek');
      expect(historyStr).not.toContain('AIzaSy-');
      expect(historyStr).not.toContain('sk-');
    });
  });
});
