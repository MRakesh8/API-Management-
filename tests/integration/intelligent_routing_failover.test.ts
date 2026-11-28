import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  apiGroups,
  createPgliteTestDatabase,
  createPgDatabase,
  desc,
  eq,
  extractRows,
  gatewayRequests,
  groupCredentials,
  projects,
  projectApiKeys,
  providerCredentials,
  providers,
  runMigrations,
  users,
  withTenantTx,
  type DatabaseConnection,
} from '@nova/database';
import { createLogger } from '@nova/observability';
import {
  createRedisClient,
  InMemoryRedisClient,
  type RedisStoreClient,
} from '@nova/redis';
import {
  buildKekKeyring,
  computeCredentialFingerprint,
  encryptCredentialSecret,
  generateNovaProjectApiKey,
} from '@nova/security';
import { createGatewayApp } from '../../apps/gateway/src/app.js';
import type { GatewayConfig } from '../../apps/gateway/src/config.js';
import { selectCandidatePool } from '../../apps/gateway/src/pipeline/credentialSelector.js';

const MASTER_KEK = 'routing-integration-master-kek-32-chars!';
const API_KEY_PEPPER = 'routing-integration-api-key-pepper-32!';
const FINGERPRINT_SECRET = 'routing-fingerprint-secret-32-chars-long!';

describe('Intelligent Routing & Failover Integration Suite', () => {
  let dbConn: DatabaseConnection;
  let redis: RedisStoreClient;
  let gwApp: ReturnType<typeof createGatewayApp>;

  let testUserId: string;
  let testProjectId: string;
  let foreignProjectId: string;
  let validRawProjectKey: string;

  let primaryCredId: string;
  let secondaryCredId: string;
  let degradedCredId: string;
  let disabledCredId: string;
  let foreignCredId: string;
  let testGroupId: string;

  let customFetchHandler: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response | undefined>) | null = null;

  const mockUpstreamFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (customFetchHandler) {
      const custom = await customFetchHandler(input, init);
      if (custom !== undefined) return custom;
    }

    const authHeader = (init?.headers as Record<string, string>)?.['Authorization'] || '';

    // Simulate behavior based on the specific upstream key used
    if (authHeader.includes('primary-openai-key')) {
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-from-primary',
          object: 'chat.completion',
          created: 1700000000,
          model: 'gpt-4o',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Primary response.' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (authHeader.includes('secondary-openai-key')) {
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-from-secondary',
          object: 'chat.completion',
          created: 1700000000,
          model: 'gpt-4o',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Secondary failover response.' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (authHeader.includes('degraded-openai-key')) {
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-from-degraded',
          object: 'chat.completion',
          created: 1700000000,
          model: 'gpt-4o',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Degraded fallback response.' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 7, total_tokens: 17 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  });

  async function getLatestGatewayRequest() {
    await new Promise((r) => setTimeout(r, 60));
    return await withTenantTx(dbConn.db, testUserId, async (tx) => {
      const rows = extractRows<{
        credentialId: string | null;
        retryCount: number | null;
        failoverReason: string | null;
        attemptedCredentials: string[] | null;
        circuitBreakerStatus: string | null;
      }>(
        await tx
          .select({
            credentialId: gatewayRequests.credentialId,
            retryCount: gatewayRequests.retryCount,
            failoverReason: gatewayRequests.failoverReason,
            attemptedCredentials: gatewayRequests.attemptedCredentials,
            circuitBreakerStatus: gatewayRequests.circuitBreakerStatus,
          })
          .from(gatewayRequests)
          .where(eq(gatewayRequests.projectId, testProjectId))
          .orderBy(desc(gatewayRequests.createdAt))
          .limit(1),
      );
      return rows[0] || null;
    });
  }

  beforeAll(async () => {
    const externalDbUrl = process.env['TEST_DATABASE_URL'];
    if (externalDbUrl) {
      dbConn = createPgDatabase(externalDbUrl);
      await runMigrations(dbConn);
    } else {
      dbConn = await createPgliteTestDatabase();
    }

    const externalRedisUrl = process.env['TEST_REDIS_URL'];
    redis = externalRedisUrl ? createRedisClient(externalRedisUrl) : new InMemoryRedisClient();

    const kekKeyring = buildKekKeyring(MASTER_KEK, {}, 1);
    const logger = createLogger({ service: 'failover-test', level: 'silent' });

    const gwConfig: GatewayConfig = {
      nodeEnv: 'test',
      port: 4101,
      databaseUrl: 'unused',
      redisUrl: 'unused',
      corsOrigins: ['*'],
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
      fetchImpl: mockUpstreamFetch as unknown as typeof fetch,
    });

    // 1. Seed user
    const [user] = extractRows<{ id: string }>(
      await dbConn.db
        .insert(users)
        .values({
          email: 'routing-tester@nova.example',
          displayName: 'Routing Tester',
        })
        .returning({ id: users.id }),
    );
    testUserId = user!.id;

    // 2. Seed primary project & foreign project
    const [proj] = extractRows<{ id: string }>(
      await dbConn.db
        .insert(projects)
        .values({
          ownerUserId: testUserId,
          name: 'Intelligent Routing Project',
          slug: 'routing-proj-' + Date.now(),
          status: 'active',
          rpmLimit: 600,
        })
        .returning({ id: projects.id }),
    );
    testProjectId = proj!.id;

    const [foreignProj] = extractRows<{ id: string }>(
      await dbConn.db
        .insert(projects)
        .values({
          ownerUserId: testUserId,
          name: 'Foreign Project',
          slug: 'foreign-proj-' + Date.now(),
          status: 'active',
          rpmLimit: 600,
        })
        .returning({ id: projects.id }),
    );
    foreignProjectId = foreignProj!.id;

    // 3. Seed NOVA API key
    const keyGen = generateNovaProjectApiKey(API_KEY_PEPPER, 'live');
    validRawProjectKey = keyGen.plaintext;
    await dbConn.db.insert(projectApiKeys).values({
      projectId: testProjectId,
      ownerUserId: testUserId,
      name: 'Routing Test Key',
      keyHash: keyGen.keyHash,
      keyPrefix: keyGen.keyPrefix,
      keyLast4: keyGen.keyLast4,
      status: 'active',
    });

    // 4. Query provider
    const [openaiProv] = extractRows<{ id: string }>(
      await dbConn.db.select({ id: providers.id }).from(providers).where(eq(providers.slug, 'openai')),
    );

    // 5. Seed credentials in testProjectId
    // Credential 1: Primary (Healthy, Tier 1, Weight 100)
    primaryCredId = crypto.randomUUID();
    const enc1 = encryptCredentialSecret({
      plaintext: 'sk-primary-openai-key-1111',
      projectId: testProjectId,
      credentialId: primaryCredId,
      providerSlug: 'openai',
      keyring: kekKeyring,
    });
    await dbConn.db.insert(providerCredentials).values({
      id: primaryCredId,
      projectId: testProjectId,
      ownerUserId: testUserId,
      providerId: openaiProv!.id,
      label: 'OpenAI Primary Credential',
      keyMask: 'sk-...1111',
      encryptedSecret: enc1.encryptedSecret,
      wrappedDek: enc1.wrappedDek,
      keyVersion: enc1.keyVersion,
      secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, testProjectId, 'openai', 'sk-primary-openai-key-1111'),
      fingerprintVersion: 1,
      status: 'active',
      healthStatus: 'healthy',
      lastHealthCheckedAt: new Date(),
      lastHealthyAt: new Date(),
    });

    // Credential 2: Secondary (Unknown, Tier 2, Weight 50)
    secondaryCredId = crypto.randomUUID();
    const enc2 = encryptCredentialSecret({
      plaintext: 'sk-secondary-openai-key-2222',
      projectId: testProjectId,
      credentialId: secondaryCredId,
      providerSlug: 'openai',
      keyring: kekKeyring,
    });
    await dbConn.db.insert(providerCredentials).values({
      id: secondaryCredId,
      projectId: testProjectId,
      ownerUserId: testUserId,
      providerId: openaiProv!.id,
      label: 'OpenAI Secondary Credential',
      keyMask: 'sk-...2222',
      encryptedSecret: enc2.encryptedSecret,
      wrappedDek: enc2.wrappedDek,
      keyVersion: enc2.keyVersion,
      secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, testProjectId, 'openai', 'sk-secondary-openai-key-2222'),
      fingerprintVersion: 1,
      status: 'active',
      healthStatus: 'unknown',
    });

    // Credential 3: Degraded (Degraded, Tier 3, Weight 10)
    degradedCredId = crypto.randomUUID();
    const enc3 = encryptCredentialSecret({
      plaintext: 'sk-degraded-openai-key-3333',
      projectId: testProjectId,
      credentialId: degradedCredId,
      providerSlug: 'openai',
      keyring: kekKeyring,
    });
    await dbConn.db.insert(providerCredentials).values({
      id: degradedCredId,
      projectId: testProjectId,
      ownerUserId: testUserId,
      providerId: openaiProv!.id,
      label: 'OpenAI Degraded Credential',
      keyMask: 'sk-...3333',
      encryptedSecret: enc3.encryptedSecret,
      wrappedDek: enc3.wrappedDek,
      keyVersion: enc3.keyVersion,
      secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, testProjectId, 'openai', 'sk-degraded-openai-key-3333'),
      fingerprintVersion: 1,
      status: 'active',
      healthStatus: 'degraded',
      lastHealthCheckedAt: new Date(),
    });

    // Credential 4: Disabled (Must NEVER be selected)
    disabledCredId = crypto.randomUUID();
    const enc4 = encryptCredentialSecret({
      plaintext: 'sk-disabled-openai-key-4444',
      projectId: testProjectId,
      credentialId: disabledCredId,
      providerSlug: 'openai',
      keyring: kekKeyring,
    });
    await dbConn.db.insert(providerCredentials).values({
      id: disabledCredId,
      projectId: testProjectId,
      ownerUserId: testUserId,
      providerId: openaiProv!.id,
      label: 'OpenAI Disabled Credential',
      keyMask: 'sk-...4444',
      encryptedSecret: enc4.encryptedSecret,
      wrappedDek: enc4.wrappedDek,
      keyVersion: enc4.keyVersion,
      secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, testProjectId, 'openai', 'sk-disabled-openai-key-4444'),
      fingerprintVersion: 1,
      status: 'disabled',
      healthStatus: 'healthy',
    });

    // Credential 5: Foreign Project (Cross-tenant leak prevention)
    foreignCredId = crypto.randomUUID();
    const enc5 = encryptCredentialSecret({
      plaintext: 'sk-foreign-openai-key-5555',
      projectId: foreignProjectId,
      credentialId: foreignCredId,
      providerSlug: 'openai',
      keyring: kekKeyring,
    });
    await dbConn.db.insert(providerCredentials).values({
      id: foreignCredId,
      projectId: foreignProjectId,
      ownerUserId: testUserId,
      providerId: openaiProv!.id,
      label: 'Foreign OpenAI Credential',
      keyMask: 'sk-...5555',
      encryptedSecret: enc5.encryptedSecret,
      wrappedDek: enc5.wrappedDek,
      keyVersion: enc5.keyVersion,
      secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, foreignProjectId, 'openai', 'sk-foreign-openai-key-5555'),
      fingerprintVersion: 1,
      status: 'active',
      healthStatus: 'healthy',
    });

    // 6. Create API Group pooling Primary, Secondary, Degraded
    const [groupRecord] = extractRows<{ id: string }>(
      await dbConn.db
        .insert(apiGroups)
        .values({
          projectId: testProjectId,
          ownerUserId: testUserId,
          name: 'Production OpenAI Resilient Pool',
          isEnabled: true,
          priorityTier: 1,
          weight: 100,
          routingStrategy: 'health_priority',
          failoverEnabled: true,
          maxFailoverAttempts: 3,
          circuitBreakerEnabled: true,
        })
        .returning({ id: apiGroups.id }),
    );
    testGroupId = groupRecord!.id;

    await dbConn.db.insert(groupCredentials).values([
      {
        projectId: testProjectId,
        ownerUserId: testUserId,
        groupId: testGroupId,
        credentialId: primaryCredId,
        isEnabled: true,
        weight: 100,
      },
      {
        projectId: testProjectId,
        ownerUserId: testUserId,
        groupId: testGroupId,
        credentialId: secondaryCredId,
        isEnabled: true,
        weight: 50,
      },
      {
        projectId: testProjectId,
        ownerUserId: testUserId,
        groupId: testGroupId,
        credentialId: degradedCredId,
        isEnabled: true,
        weight: 10,
      },
      {
        projectId: testProjectId,
        ownerUserId: testUserId,
        groupId: testGroupId,
        credentialId: disabledCredId,
        isEnabled: false,
        weight: 10,
      },
    ]);
  });

  afterAll(async () => {
    await redis.quit().catch(() => undefined);
    await dbConn.close().catch(() => undefined);
  });

  afterEach(async () => {
    customFetchHandler = null;
    mockUpstreamFetch.mockClear();
    await redis.del(
      `nova:cb:openai:${primaryCredId}:fails`,
      `nova:cb:openai:${primaryCredId}:open`,
      `nova:cb:openai:${primaryCredId}:tripped`,
      `nova:cb:openai:${primaryCredId}:halfopen_lock`,
    );
  });

  describe('Candidate Pool Selection (selectCandidatePool)', () => {
    it('returns candidate pool sorted by health status (healthy > unknown > degraded) and priority', async () => {
      const candidates = await selectCandidatePool(dbConn.db, testProjectId, 'openai', testGroupId);

      expect(candidates.length).toBe(3);
      // Primary (healthy) must be first
      expect(candidates[0]!.credentialId).toBe(primaryCredId);
      expect(candidates[0]!.healthStatus).toBe('healthy');

      // Secondary (unknown) must be second
      expect(candidates[1]!.credentialId).toBe(secondaryCredId);
      expect(candidates[1]!.healthStatus).toBe('unknown');

      // Degraded must be third
      expect(candidates[2]!.credentialId).toBe(degradedCredId);
      expect(candidates[2]!.healthStatus).toBe('degraded');

      // Disabled credential must NEVER be returned
      const hasDisabled = candidates.some((c) => c.credentialId === disabledCredId);
      expect(hasDisabled).toBe(false);

      // Foreign project credential must NEVER be returned
      const hasForeign = candidates.some((c) => c.credentialId === foreignCredId);
      expect(hasForeign).toBe(false);
    });

    it('respects excludeIds parameter to filter out already-attempted credentials', async () => {
      const candidates = await selectCandidatePool(
        dbConn.db,
        testProjectId,
        'openai',
        testGroupId,
        10,
        [primaryCredId],
      );

      expect(candidates.length).toBe(2);
      expect(candidates[0]!.credentialId).toBe(secondaryCredId);
      expect(candidates[1]!.credentialId).toBe(degradedCredId);
    });
  });

  describe('Intelligent Failover Routing End-to-End', () => {
    it('routes successfully to primary credential when it is healthy', async () => {
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hello' }],
        });

      expect(res.status).toBe(200);
      expect(res.body.choices[0].message.content).toBe('Primary response.');

      // Check request telemetry in database
      const logged = await getLatestGatewayRequest();
      expect(logged).toBeDefined();
      expect(logged!.credentialId).toBe(primaryCredId);
      expect(logged!.retryCount).toBe(0);
      expect(logged!.failoverReason).toBeNull();
      expect(logged!.attemptedCredentials).toEqual([primaryCredId]);
    });

    it('automatically fails over to secondary credential when primary returns 500 server error', async () => {
      customFetchHandler = async (_input, init) => {
        const auth = (init?.headers as Record<string, string>)?.['Authorization'] || '';
        if (auth.includes('primary-openai-key')) {
          return new Response(
            JSON.stringify({ error: { message: 'Internal server outage', type: 'api_error' } }),
            { status: 500, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return undefined; // fallback to default handler for secondary
      };

      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Failover test' }],
        });

      expect(res.status).toBe(200);
      expect(res.body.choices[0].message.content).toBe('Secondary failover response.');

      // Telemetry should verify failover happened
      const logged = await getLatestGatewayRequest();
      expect(logged).toBeDefined();
      expect(logged!.credentialId).toBe(secondaryCredId);
      expect(logged!.retryCount).toBe(1);
      expect(logged!.failoverReason).toContain('Internal server outage');
      expect(logged!.attemptedCredentials).toEqual([primaryCredId, secondaryCredId]);
    });

    it('automatically fails over to secondary credential when primary returns 429 rate limit', async () => {
      customFetchHandler = async (_input, init) => {
        const auth = (init?.headers as Record<string, string>)?.['Authorization'] || '';
        if (auth.includes('primary-openai-key')) {
          return new Response(
            JSON.stringify({ error: { message: 'Rate limit reached', type: 'rate_limit_error' } }),
            { status: 429, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return undefined;
      };

      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Rate limit test' }],
        });

      expect(res.status).toBe(200);
      expect(res.body.choices[0].message.content).toBe('Secondary failover response.');
    });

    it('fails fast without failover when primary fails with non-retryable 400 Bad Request', async () => {
      customFetchHandler = async (_input, init) => {
        const auth = (init?.headers as Record<string, string>)?.['Authorization'] || '';
        if (auth.includes('primary-openai-key')) {
          return new Response(
            JSON.stringify({ error: { message: 'Invalid prompt structure', type: 'invalid_request_error' } }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return undefined;
      };

      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Bad request test' }],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('Invalid prompt structure');

      // Check telemetry: only 1 attempt, 0 retries
      const logged = await getLatestGatewayRequest();
      expect(logged).toBeDefined();
      expect(logged!.credentialId).toBe(primaryCredId);
      expect(logged!.retryCount).toBe(0);
      expect(logged!.attemptedCredentials).toEqual([primaryCredId]);
    });

    it('falls back to degraded credential when both primary and secondary fail with 500', async () => {
      customFetchHandler = async (_input, init) => {
        const auth = (init?.headers as Record<string, string>)?.['Authorization'] || '';
        if (auth.includes('primary-openai-key') || auth.includes('secondary-openai-key')) {
          return new Response(
            JSON.stringify({ error: { message: 'Upstream node failure' } }),
            { status: 500, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return undefined; // degraded handles this
      };

      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Fallback to degraded test' }],
        });

      expect(res.status).toBe(200);
      expect(res.body.choices[0].message.content).toBe('Degraded fallback response.');

      const logged = await getLatestGatewayRequest();
      expect(logged).toBeDefined();
      expect(logged!.credentialId).toBe(degradedCredId);
      expect(logged!.retryCount).toBe(2);
      expect(logged!.attemptedCredentials).toEqual([secondaryCredId, primaryCredId, degradedCredId]);
    });

    it('trips circuit breaker after consecutive failures and bypasses tripped candidate', async () => {
      // 1. Force primary to fail repeatedly with 500 to trip breaker (threshold = 3)
      customFetchHandler = async (_input, init) => {
        const auth = (init?.headers as Record<string, string>)?.['Authorization'] || '';
        if (auth.includes('primary-openai-key')) {
          return new Response(
            JSON.stringify({ error: { message: 'Repeated 500 for CB' } }),
            { status: 500, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return undefined;
      };

      // Request 1: fails primary, fails over to secondary
      await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({ model: 'gpt-4o', messages: [{ role: 'user', content: 'Req 1' }] });

      // Request 2: fails primary, fails over to secondary
      await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({ model: 'gpt-4o', messages: [{ role: 'user', content: 'Req 2' }] });

      // Request 3: fails primary (3rd failure -> trips CB open), fails over to secondary
      await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({ model: 'gpt-4o', messages: [{ role: 'user', content: 'Req 3' }] });

      mockUpstreamFetch.mockClear();

      // Request 4: Circuit breaker is OPEN for primary!
      // Primary should be bypassed BEFORE upstream HTTP call
      const res4 = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({ model: 'gpt-4o', messages: [{ role: 'user', content: 'Req 4 with CB' }] });

      expect(res4.status).toBe(200);
      expect(res4.body.choices[0].message.content).toBe('Secondary failover response.');

      // Check that upstream fetch was called ONLY with secondary key (primary was completely bypassed)
      const fetchCalls = mockUpstreamFetch.mock.calls;
      expect(fetchCalls.length).toBe(1);
      const callAuth = (fetchCalls[0]?.[1]?.headers as Record<string, string>)?.['Authorization'] || '';
      expect(callAuth).toContain('secondary-openai-key');
      expect(callAuth).not.toContain('primary-openai-key');
    });

    it('ROUTE-01: genuine proportional weighted routing across credentials in a weighted group', async () => {
      // 1. Create a dedicated weighted API Group (weights: primary=70, secondary=30)
      const [weightedGroup] = extractRows<{ id: string }>(
        await dbConn.db
          .insert(apiGroups)
          .values({
            projectId: testProjectId,
            ownerUserId: testUserId,
            name: 'Weighted Routing Integration Pool',
            isEnabled: true,
            priorityTier: 1,
            weight: 100,
            routingStrategy: 'weighted',
            failoverEnabled: true,
            maxFailoverAttempts: 3,
            circuitBreakerEnabled: true,
          })
          .returning({ id: apiGroups.id }),
      );

      // Link primary (weight 70) and secondary (weight 30)
      await dbConn.db.insert(groupCredentials).values([
        {
          projectId: testProjectId,
          ownerUserId: testUserId,
          groupId: weightedGroup!.id,
          credentialId: primaryCredId,
          isEnabled: true,
          weight: 70,
        },
        {
          projectId: testProjectId,
          ownerUserId: testUserId,
          groupId: weightedGroup!.id,
          credentialId: secondaryCredId,
          isEnabled: true,
          weight: 30,
        },
      ]);

      // Reset health statuses to 'healthy' for both credentials to ensure they share
      // the same health tier — prior tests may have mutated them in the DB.
      await dbConn.db.update(providerCredentials)
        .set({ healthStatus: 'healthy' })
        .where(eq(providerCredentials.id, primaryCredId));
      await dbConn.db.update(providerCredentials)
        .set({ healthStatus: 'healthy' })
        .where(eq(providerCredentials.id, secondaryCredId));

      let primaryCalls = 0;
      let secondaryCalls = 0;
      const totalRequests = 40;

      for (let i = 0; i < totalRequests; i++) {
        mockUpstreamFetch.mockClear();
        const res = await request(gwApp)
          .post('/v1/chat/completions')
          .set('Authorization', `Bearer ${validRawProjectKey}`)
          .set('x-nova-group', weightedGroup!.id)
          .send({ model: 'gpt-4o', messages: [{ role: 'user', content: `Weighted test ${i}` }] });

        expect(res.status).toBe(200);
        const calls = mockUpstreamFetch.mock.calls;
        expect(calls.length).toBe(1);
        const auth = (calls[0]?.[1]?.headers as Record<string, string>)?.['Authorization'] || '';
        if (auth.includes('primary-openai-key')) {
          primaryCalls++;
        } else if (auth.includes('secondary-openai-key')) {
          secondaryCalls++;
        }
      }

      // Both credentials MUST receive traffic under weighted distribution
      // With 70/30 weights across 40 requests, deterministic DESC would give 40/0!
      // Genuine weighted distribution ensures both get traffic proportionally.
      expect(primaryCalls).toBeGreaterThan(0);
      expect(secondaryCalls).toBeGreaterThan(0);
      expect(primaryCalls + secondaryCalls).toBe(totalRequests);
      // Primary with weight 70 should receive more requests than secondary with weight 30
      expect(primaryCalls).toBeGreaterThan(secondaryCalls);
    });

    it('CB-01: half-open probe failure immediately re-opens circuit breaker with full cooldown', async () => {
      // Reset primary to 'healthy' so it is selected first by pool ordering
      await dbConn.db.update(providerCredentials)
        .set({ healthStatus: 'healthy' })
        .where(eq(providerCredentials.id, primaryCredId));

      // 1. Manually configure primary credential to be in half-open state (trippedKey exists, openKey expired)
      const cbTarget = `openai:${primaryCredId}`;
      await redis.del(
        `nova:cb:${cbTarget}:fails`,
        `nova:cb:${cbTarget}:open`,
        `nova:cb:${cbTarget}:tripped`,
        `nova:cb:${cbTarget}:halfopen_lock`,
      );
      await redis.set(`nova:cb:${cbTarget}:tripped`, '1', 'EX', 60);

      // Verify it is in half-open state
      const openKey = await redis.get(`nova:cb:${cbTarget}:open`);
      const trippedKey = await redis.get(`nova:cb:${cbTarget}:tripped`);
      expect(openKey).toBeNull();
      expect(trippedKey).not.toBeNull();

      // Configure mock upstream to fail primary probe with 503
      customFetchHandler = async (input, init) => {
        const authHeader = (init?.headers as Record<string, string>)?.['Authorization'] || '';
        if (authHeader.includes('primary-openai-key')) {
          return new Response(
            JSON.stringify({ error: { message: 'Provider unavailable during probe', type: 'service_unavailable' } }),
            { status: 503, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return undefined; // Let secondary succeed
      };

      mockUpstreamFetch.mockClear();

      // Send request: Primary trial probe runs, fails with 503, should immediately re-open CB and fail over to secondary
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .set('x-nova-group', testGroupId)
        .send({ model: 'gpt-4o', messages: [{ role: 'user', content: 'Probe test' }] });

      expect(res.status).toBe(200);
      expect(res.body.choices[0].message.content).toBe('Secondary failover response.');

      // Check CB state: MUST be immediately OPEN now (not half-open or closed)
      const openKeyAfter = await redis.get(`nova:cb:${cbTarget}:open`);
      expect(openKeyAfter).not.toBeNull();

      // Check half-open lock: MUST be cleared
      const lockKeyAfter = await redis.get(`nova:cb:${cbTarget}:halfopen_lock`);
      expect(lockKeyAfter).toBeNull();

      // Clean up
      customFetchHandler = null;
      await redis.del(
        `nova:cb:${cbTarget}:fails`,
        `nova:cb:${cbTarget}:open`,
        `nova:cb:${cbTarget}:tripped`,
        `nova:cb:${cbTarget}:halfopen_lock`,
      );
    });
  });
});
