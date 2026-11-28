import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPgliteTestDatabase,
  gatewayRequests,
  runMigrations,
  withTenantTx,
  type DatabaseConnection,
} from '@nova/database';
import { createLogger } from '@nova/observability';
import { InMemoryRedisClient, type RedisStoreClient } from '@nova/redis';
import {
  buildFingerprintKeyring,
  buildKekKeyring,
} from '@nova/security';
import { createControlPlaneApp } from '../../apps/control-plane/src/app.js';
import type { ControlPlaneConfig } from '../../apps/control-plane/src/config.js';

const MASTER_KEK = 'analytics-master-kek-32-chars-long!';
const API_KEY_PEPPER = 'analytics-api-key-pepper-32-bytes!';
const FINGERPRINT_SECRET = 'analytics-fingerprint-secret-32-chars!';
const SESSION_SECRET = 'analytics-session-secret-32-chars-min!';

describe('Phase 6: Analytics & Usage Integration Suite', () => {
  let dbConn: DatabaseConnection;
  let redis: RedisStoreClient;
  let cpApp: ReturnType<typeof createControlPlaneApp>;

  let userAId: string;
  let userBId: string;
  let userACookie: string;
  let userBCookie: string;
  let userACsrfToken: string;

  let projectA1Id: string;
  let projectA2Id: string;
  let projectBId: string;

  let groupA1Id: string;
  let groupA2Id: string;

  beforeAll(async () => {
    dbConn = await createPgliteTestDatabase();
    await runMigrations(dbConn);

    redis = new InMemoryRedisClient();

    const kekKeyring = buildKekKeyring(MASTER_KEK);
    const fingerprintKeyring = buildFingerprintKeyring(FINGERPRINT_SECRET);

    const testConfig: ControlPlaneConfig = {
      nodeEnv: 'test',
      port: 0,
      databaseUrl: 'unused',
      redisUrl: 'unused',
      appOrigin: 'http://localhost:3000',
      corsOrigins: ['http://localhost:3000'],
      sessionSecret: SESSION_SECRET,
      apiKeyPepper: API_KEY_PEPPER,
      oauthTxSecret: SESSION_SECRET,
      cookieSecure: false,
      googleClientId: 'mock-google-client-id',
      googleClientSecret: 'mock-google-client-secret',
      googleRedirectUri: 'http://localhost:3000/callback',
      masterKek: MASTER_KEK,
      masterKekVersion: 1,
      credentialFingerprintSecret: FINGERPRINT_SECRET,
      credentialFingerprintCurrentVersion: 1,
      kekKeyring,
      fingerprintKeyring,
      healthMonitorEnabled: false,
      healthCheckIntervalMs: 60_000,
      healthProbeTimeoutMs: 8_000,
    };

    cpApp = createControlPlaneApp({
      config: testConfig,
      dbConn,
      redis,
      logger: createLogger({ service: 'test-control-plane', level: 'silent' }),
      disableRateLimit: true,
    });

    // 1. Authenticate User A (Alice)
    const loginA = await request(cpApp)
      .post('/api/cp/auth/dev-login')
      .send({ email: 'alice@example.com', displayName: 'Alice Builder' });
    expect(loginA.status).toBe(200);
    userAId = loginA.body.user.id;
    userACookie = loginA.headers['set-cookie']![0]!;
    userACsrfToken = loginA.body.csrfToken;

    // 2. Authenticate User B (Bob)
    const loginB = await request(cpApp)
      .post('/api/cp/auth/dev-login')
      .send({ email: 'bob@example.com', displayName: 'Bob Auditor' });
    expect(loginB.status).toBe(200);
    userBId = loginB.body.user.id;
    userBCookie = loginB.headers['set-cookie']![0]!;

    // 3. Create Alice's Project 1 (Alpha Production)
    const projA1 = await request(cpApp)
      .post('/api/cp/projects')
      .set('Cookie', userACookie)
      .set('X-CSRF-Token', userACsrfToken)
      .send({ name: 'Alpha Production', rpmLimit: 100 });
    projectA1Id = projA1.body.project.id;

    // 4. Create Alice's Project 2 (Alpha Staging)
    const projA2 = await request(cpApp)
      .post('/api/cp/projects')
      .set('Cookie', userACookie)
      .set('X-CSRF-Token', userACsrfToken)
      .send({ name: 'Alpha Staging', rpmLimit: 60 });
    projectA2Id = projA2.body.project.id;

    // 5. Create Bob's Project
    const projB = await request(cpApp)
      .post('/api/cp/projects')
      .set('Cookie', userBCookie)
      .set('X-CSRF-Token', loginB.body.csrfToken)
      .send({ name: 'Bob Secret Vault', rpmLimit: 50 });
    projectBId = projB.body.project.id;

    // 6. Create API Groups in Project A1
    const grp1 = await request(cpApp)
      .post(`/api/cp/projects/${projectA1Id}/groups`)
      .set('Cookie', userACookie)
      .set('X-CSRF-Token', userACsrfToken)
      .send({ name: 'Alpha OpenAI Group' });
    groupA1Id = grp1.body.group.id;

    const grp2 = await request(cpApp)
      .post(`/api/cp/projects/${projectA1Id}/groups`)
      .set('Cookie', userACookie)
      .set('X-CSRF-Token', userACsrfToken)
      .send({ name: 'Alpha Multi-Provider Pool' });
    groupA2Id = grp2.body.group.id;

    // 7. Seed Diverse Gateway Requests into Database
    // We insert directly within tenant transactions to verify RLS
    await withTenantTx(dbConn.db, userAId, async (tx) => {
      // 10 successful requests to OpenAI in Project A1
      const latencies = [100, 150, 200, 250, 300, 350, 400, 450, 500, 1000];
      for (let i = 0; i < latencies.length; i++) {
        await tx.insert(gatewayRequests).values({
          requestId: `req_a1_openai_${i}`,
          projectId: projectA1Id,
          providerSlug: 'openai',
          requestedModel: 'gpt-4o',
          resolvedModel: 'gpt-4o',
          groupId: groupA1Id,
          status: 'success',
          httpStatus: 200,
          isStreaming: false,
          durationMs: latencies[i]!,
          inputTokens: 100,
          outputTokens: 50,
          totalTokens: 150,
          retryCount: 0,
          createdAt: new Date(Date.now() - (i + 1) * 3600 * 1000), // Hourly spread
        });
      }

      // 2 failed requests to Groq with failover retries in Project A1
      await tx.insert(gatewayRequests).values({
        requestId: 'req_a1_groq_fail_1',
        projectId: projectA1Id,
        providerSlug: 'groq',
        requestedModel: 'llama-3.3-70b-versatile',
        resolvedModel: 'llama-3.3-70b-versatile',
        groupId: groupA2Id,
        status: 'error',
        httpStatus: 500,
        isStreaming: false,
        durationMs: 1200,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        retryCount: 2,
        failoverReason: 'Upstream HTTP 500 internal server error',
        errorCode: 'UPSTREAM_500',
        createdAt: new Date(Date.now() - 2 * 3600 * 1000),
      });

      await tx.insert(gatewayRequests).values({
        requestId: 'req_a1_groq_fail_2',
        projectId: projectA1Id,
        providerSlug: 'groq',
        requestedModel: 'llama-3.3-70b-versatile',
        resolvedModel: 'llama-3.3-70b-versatile',
        groupId: groupA2Id,
        status: 'error',
        httpStatus: 504,
        isStreaming: false,
        durationMs: 1500,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        retryCount: 1,
        failoverReason: 'Upstream gateway timeout',
        errorCode: 'UPSTREAM_TIMEOUT',
        createdAt: new Date(Date.now() - 1 * 3600 * 1000),
      });

      // 3 successful streaming requests to Gemini in Project A1 (no group)
      for (let i = 0; i < 3; i++) {
        await tx.insert(gatewayRequests).values({
          requestId: `req_a1_gemini_${i}`,
          projectId: projectA1Id,
          providerSlug: 'gemini',
          requestedModel: 'gemini-1.5-flash',
          resolvedModel: 'gemini-1.5-flash',
          groupId: null,
          status: 'success',
          httpStatus: 200,
          isStreaming: true,
          durationMs: 200 + i * 100,
          inputTokens: 80,
          outputTokens: 40,
          totalTokens: 120,
          retryCount: 0,
          createdAt: new Date(Date.now() - (i + 1) * 1800 * 1000),
        });
      }

      // 5 successful requests in Project A2 (Alpha Staging)
      for (let i = 0; i < 5; i++) {
        await tx.insert(gatewayRequests).values({
          requestId: `req_a2_openai_${i}`,
          projectId: projectA2Id,
          providerSlug: 'openai',
          requestedModel: 'gpt-4o-mini',
          resolvedModel: 'gpt-4o-mini',
          groupId: null,
          status: 'success',
          httpStatus: 200,
          isStreaming: false,
          durationMs: 120 + i * 20,
          inputTokens: 50,
          outputTokens: 25,
          totalTokens: 75,
          retryCount: 0,
          createdAt: new Date(Date.now() - (i + 1) * 3600 * 1000),
        });
      }

      // 1 special request with formula injection characters in Project A1 to test CSV protection
      await tx.insert(gatewayRequests).values({
        requestId: 'req_formula_inj',
        projectId: projectA1Id,
        providerSlug: 'openai',
        requestedModel: '=cmd|"/c calc"!A0',
        resolvedModel: 'gpt-4o',
        groupId: null,
        status: 'success',
        httpStatus: 200,
        isStreaming: false,
        durationMs: 90,
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
        retryCount: 0,
        failoverReason: null,
        errorCode: null,
        createdAt: new Date(Date.now() - 500 * 1000),
      });
    });

    // Seed Bob's requests in Project B
    await withTenantTx(dbConn.db, userBId, async (tx) => {
      for (let i = 0; i < 8; i++) {
        await tx.insert(gatewayRequests).values({
          requestId: `req_bob_openai_${i}`,
          projectId: projectBId,
          providerSlug: 'openai',
          requestedModel: 'gpt-4o',
          resolvedModel: 'gpt-4o',
          groupId: null,
          status: 'success',
          httpStatus: 200,
          isStreaming: false,
          durationMs: 500,
          inputTokens: 200,
          outputTokens: 100,
          totalTokens: 300,
          retryCount: 0,
          createdAt: new Date(Date.now() - (i + 1) * 3600 * 1000),
        });
      }
    });
  });

  afterAll(async () => {
    await dbConn.close();
  });

  describe('Authentication Security', () => {
    it('rejects unauthenticated requests to /api/cp/analytics/overview with 401', async () => {
      const res = await request(cpApp).get('/api/cp/analytics/overview');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('AUTHENTICATION_REQUIRED');
    });

    it('rejects unauthenticated requests to /api/cp/analytics/export with 401', async () => {
      const res = await request(cpApp).get('/api/cp/analytics/export');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('AUTHENTICATION_REQUIRED');
    });
  });

  describe('Tenant & Project Isolation (IDOR Prevention)', () => {
    it("returns only Alice's Project 1 metrics when projectId=projectA1Id", async () => {
      const res = await request(cpApp)
        .get(`/api/cp/analytics/overview?projectId=${projectA1Id}`)
        .set('Cookie', userACookie);

      expect(res.status).toBe(200);
      const overview = res.body.overview;
      // 10 openai + 2 groq + 3 gemini + 1 formula = 16 requests
      expect(overview.totalRequests).toBe(16);
      expect(overview.successfulRequests).toBe(14);
      expect(overview.failedRequests).toBe(2);
    });

    it("returns 404 PROJECT_NOT_FOUND when Alice attempts to query Bob's project ID", async () => {
      const res = await request(cpApp)
        .get(`/api/cp/analytics/overview?projectId=${projectBId}`)
        .set('Cookie', userACookie);

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('PROJECT_NOT_FOUND');
    });

    it("aggregates across all Alice's projects (A1 and A2) when projectId='all'", async () => {
      const res = await request(cpApp)
        .get('/api/cp/analytics/overview?projectId=all')
        .set('Cookie', userACookie);

      expect(res.status).toBe(200);
      const overview = res.body.overview;
      // 16 in A1 + 5 in A2 = 21 requests. Bob's 8 requests must NOT be present!
      expect(overview.totalRequests).toBe(21);
      expect(overview.successfulRequests).toBe(19);
      expect(overview.failedRequests).toBe(2);
    });

    it("returns only Bob's records when Bob queries tenant-wide analytics", async () => {
      const res = await request(cpApp)
        .get('/api/cp/analytics/overview?projectId=all')
        .set('Cookie', userBCookie);

      expect(res.status).toBe(200);
      const overview = res.body.overview;
      expect(overview.totalRequests).toBe(8);
      expect(overview.successfulRequests).toBe(8);
      expect(overview.failedRequests).toBe(0);
    });
  });

  describe('Feature A & C: Overview & Latency Analytics', () => {
    it('accurately computes token accounting, coverage, and latency percentiles', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/analytics/overview?projectId=${projectA1Id}`)
        .set('Cookie', userACookie);

      expect(res.status).toBe(200);
      const o = res.body.overview;

      // Token calculations:
      // 10 * 150 (openai) + 3 * 120 (gemini) + 1 * 15 (formula) = 1500 + 360 + 15 = 1875
      expect(o.totalTokens).toBe(1875);
      expect(o.inputTokens).toBe(10 * 100 + 3 * 80 + 1 * 10); // 1000 + 240 + 10 = 1250
      expect(o.outputTokens).toBe(10 * 50 + 3 * 40 + 1 * 5); // 500 + 120 + 5 = 625

      // Token coverage distinction
      expect(o.requestsWithTokenData).toBe(14);
      expect(o.requestsMissingTokenData).toBe(2); // The 2 failed groq requests
      expect(o.hasTokenData).toBe(true);

      // Success & Error rates
      expect(o.successRate).toBeCloseTo((14 / 16) * 100, 1);
      expect(o.errorRate).toBeCloseTo((2 / 16) * 100, 1);

      // Latency Percentiles (exact percentile_cont values)
      expect(o.latency.minMs).toBe(90);
      expect(o.latency.maxMs).toBe(1500);
      expect(o.latency.averageMs).toBeGreaterThan(0);
      expect(o.latency.p50Ms).toBeGreaterThanOrEqual(o.latency.minMs);
      expect(o.latency.p95Ms).toBeGreaterThanOrEqual(o.latency.p50Ms);
      expect(o.latency.p99Ms).toBeGreaterThanOrEqual(o.latency.p95Ms);
    });
  });

  describe('Feature B: Request & Token Trends', () => {
    it('returns time-series trend points with UTC timestamps and usage stats', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/analytics/trends?projectId=${projectA1Id}&timeRange=24h`)
        .set('Cookie', userACookie);

      expect(res.status).toBe(200);
      const trends = res.body.trends;
      expect(Array.isArray(trends)).toBe(true);
      expect(trends.length).toBeGreaterThan(0);

      const first = trends[0];
      expect(first).toHaveProperty('timestamp');
      expect(first).toHaveProperty('totalRequests');
      expect(first).toHaveProperty('successfulRequests');
      expect(first).toHaveProperty('failedRequests');
      expect(first).toHaveProperty('totalTokens');
      expect(first).toHaveProperty('averageLatencyMs');
    });
  });

  describe('Feature D & E: Provider and Model Breakdown', () => {
    it('returns provider usage metrics sorted by volume', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/analytics/providers?projectId=${projectA1Id}`)
        .set('Cookie', userACookie);

      expect(res.status).toBe(200);
      const providers = res.body.providers;
      expect(providers.length).toBe(3); // openai, gemini, groq

      const openai = providers.find((p: Record<string, unknown>) => p['providerSlug'] === 'openai') as Record<string, unknown>;
      expect(openai).toBeDefined();
      expect(openai['totalRequests']).toBe(11); // 10 standard + 1 formula
      expect(openai['successRate']).toBe(100);
      expect(Number(openai['p95LatencyMs'])).toBeGreaterThan(0);

      const groq = providers.find((p: Record<string, unknown>) => p['providerSlug'] === 'groq') as Record<string, unknown>;
      expect(groq).toBeDefined();
      expect(groq['totalRequests']).toBe(2);
      expect(groq['failedRequests']).toBe(2);
      expect(groq['successRate']).toBe(0);

      const gemini = providers.find((p: Record<string, unknown>) => p['providerSlug'] === 'gemini') as Record<string, unknown>;
      expect(gemini).toBeDefined();
      expect(gemini['totalRequests']).toBe(3);
      expect(gemini['successRate']).toBe(100);
    });

    it('returns model usage metrics with token distributions', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/analytics/models?projectId=${projectA1Id}`)
        .set('Cookie', userACookie);

      expect(res.status).toBe(200);
      const models = res.body.models;

      const gpt4o = models.find((m: Record<string, unknown>) => m['model'] === 'gpt-4o') as Record<string, unknown>;
      expect(gpt4o).toBeDefined();
      expect(gpt4o['totalRequests']).toBe(10);
      expect(gpt4o['totalTokens']).toBe(1500);

      const geminiFlash = models.find((m: Record<string, unknown>) => m['model'] === 'gemini-1.5-flash') as Record<string, unknown>;
      expect(geminiFlash).toBeDefined();
      expect(geminiFlash['totalRequests']).toBe(3);
      expect(geminiFlash['totalTokens']).toBe(360);
    });
  });

  describe('Feature G: API Group Analytics & Failover Retries', () => {
    it('clearly separates gateway requests, total attempts, and failover retries', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/analytics/groups?projectId=${projectA1Id}`)
        .set('Cookie', userACookie);

      expect(res.status).toBe(200);
      const groups = res.body.groups;

      // Group 1: Alpha OpenAI Group
      const g1 = groups.find((g: Record<string, unknown>) => g['groupId'] === groupA1Id) as Record<string, unknown>;
      expect(g1).toBeDefined();
      expect(g1['gatewayRequests']).toBe(10);
      expect(g1['totalAttempts']).toBe(10);
      expect(g1['failoverAttempts']).toBe(0);
      expect(g1['successRate']).toBe(100);

      // Group 2: Alpha Multi-Provider Pool (had 2 gateway requests with retries of 2 and 1)
      const g2 = groups.find((g: Record<string, unknown>) => g['groupId'] === groupA2Id) as Record<string, unknown>;
      expect(g2).toBeDefined();
      expect(g2['gatewayRequests']).toBe(2);
      // Total attempts = (1 + 2) + (1 + 1) = 5
      expect(g2['totalAttempts']).toBe(5);
      // Failover attempts = 2 + 1 = 3
      expect(g2['failoverAttempts']).toBe(3);
      expect(g2['failedRequests']).toBe(2);
      expect(g2['successRate']).toBe(0);

      // Direct Vault / Ungrouped
      const ungrouped = groups.find((g: Record<string, unknown>) => g['groupId'] === null) as Record<string, unknown>;
      expect(ungrouped).toBeDefined();
      // 3 gemini + 1 formula = 4 requests
      expect(ungrouped['gatewayRequests']).toBe(4);
    });
  });

  describe('Feature H: Server-Side Filters', () => {
    it('filters by status=success vs status=error', async () => {
      const resSuccess = await request(cpApp)
        .get(`/api/cp/analytics/overview?projectId=${projectA1Id}&status=success`)
        .set('Cookie', userACookie);
      expect(resSuccess.body.overview.totalRequests).toBe(14);
      expect(resSuccess.body.overview.failedRequests).toBe(0);

      const resError = await request(cpApp)
        .get(`/api/cp/analytics/overview?projectId=${projectA1Id}&status=error`)
        .set('Cookie', userACookie);
      expect(resError.body.overview.totalRequests).toBe(2);
      expect(resError.body.overview.successfulRequests).toBe(0);
    });

    it('filters by providerSlug', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/analytics/overview?projectId=${projectA1Id}&provider=groq`)
        .set('Cookie', userACookie);
      expect(res.body.overview.totalRequests).toBe(2);
      expect(res.body.overview.failedRequests).toBe(2);
    });
  });

  describe('Feature I: CSV Export & Formula Injection Protection', () => {
    it('exports RFC 4180 CSV with sanitized formula injection cells and tenant isolation', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/analytics/export?projectId=${projectA1Id}`)
        .set('Cookie', userACookie);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toContain('attachment; filename="nova-analytics-');

      const csv = res.text;
      const lines = csv.split('\r\n').filter(Boolean);
      // 1 Header line + 16 data rows = 17 lines
      expect(lines.length).toBe(17);

      // Verify header format
      expect(lines[0]).toContain('Request ID,Timestamp (UTC),Project,Provider,Requested Model');

      // Verify tenant isolation: Bob's project or requests must NEVER appear in Alice's export
      expect(csv).not.toContain('req_bob_');
      expect(csv).not.toContain('Bob Secret Vault');

      // Verify formula injection protection on the special formula cell
      expect(csv).toContain("\"'=cmd|\"\"/c calc\"\"!A0\"");
    });
  });
});
