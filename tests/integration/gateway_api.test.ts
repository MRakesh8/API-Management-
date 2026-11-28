import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  apiGroups,
  createPgliteTestDatabase,
  createPgDatabase,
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

const MASTER_KEK = 'gateway-integration-master-kek-32-chars!!';
const API_KEY_PEPPER = 'gateway-integration-api-key-pepper-32-chars!';
const FINGERPRINT_SECRET = 'gateway-fingerprint-secret-32-chars-long!';

describe('Gateway API & Provider Routing Integration Suite', () => {
  let dbConn: DatabaseConnection;
  let redis: RedisStoreClient;
  let gwApp: ReturnType<typeof createGatewayApp>;

  let testUserId: string;
  let testProjectId: string;
  let validRawProjectKey: string;
  let revokedRawProjectKey: string;
  let rateLimitedRawProjectKey: string;
  let customFetchHandler: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response | undefined>) | null = null;

  const mockUpstreamFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (customFetchHandler) {
      const custom = await customFetchHandler(input, init);
      if (custom !== undefined) return custom;
    }
    const urlStr = typeof input === 'string' ? input : input.toString();

    // 1. Mock OpenAI endpoint
    if (urlStr.includes('api.openai.com/v1/chat/completions')) {
      const body = init?.body ? JSON.parse(init.body as string) : {};
      if (body.stream) {
        const streamData =
          'data: {"id":"chatcmpl-stream-1","choices":[{"delta":{"content":"Hello"}}]}\n\n' +
          'data: {"id":"chatcmpl-stream-2","choices":[{"delta":{"content":" from stream!"}}]}\n\n' +
          'data: [DONE]\n\n';
        return new Response(streamData, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      return new Response(
        JSON.stringify({
          id: 'chatcmpl-mock-openai-123',
          object: 'chat.completion',
          created: 1700000000,
          model: body.model || 'gpt-4o',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'OpenAI mock response successful.' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 15, completion_tokens: 8, total_tokens: 23 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 2. Mock Groq endpoint
    if (urlStr.includes('api.groq.com/openai/v1/chat/completions')) {
      const body = init?.body ? JSON.parse(init.body as string) : {};
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-mock-groq-456',
          object: 'chat.completion',
          created: 1700000000,
          model: body.model || 'llama-3.3-70b-versatile',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Groq mock response successful.' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 3. Mock Gemini native endpoints
    if (urlStr.includes('generativelanguage.googleapis.com')) {
      if (urlStr.includes(':streamGenerateContent')) {
        const streamData =
          'data: {"candidates":[{"content":{"parts":[{"text":"Gemini streaming chunk 1"}]}}]}\n\n' +
          'data: {"candidates":[{"content":{"parts":[{"text":" and chunk 2"}]}}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":10,"totalTokenCount":15}}\n\n';
        return new Response(streamData, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: 'Gemini native response successful.' }],
                role: 'model',
              },
              finishReason: 'STOP',
              index: 0,
            },
          ],
          usageMetadata: {
            promptTokenCount: 10,
            candidatesTokenCount: 6,
            totalTokenCount: 16,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  });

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
    const logger = createLogger({ service: 'gateway-test', level: 'silent' });

    const gwConfig: GatewayConfig = {
      nodeEnv: 'test',
      port: 4100,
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
      fetchImpl: mockUpstreamFetch as unknown as typeof fetch,
    });

    // Seed test user
    const [user] = extractRows<{ id: string }>(
      await dbConn.db
        .insert(users)
        .values({
          email: 'gateway-tester@nova.example',
          displayName: 'Gateway Tester',
        })
        .returning({ id: users.id }),
    );
    testUserId = user!.id;

    // Seed test project
    const [proj] = extractRows<{ id: string }>(
      await dbConn.db
        .insert(projects)
        .values({
          name: 'Gateway Integration Project',
          slug: 'gateway-integration-project',
          ownerUserId: testUserId,
        })
        .returning({ id: projects.id }),
    );
    testProjectId = proj!.id;

    // Seed active Project API Key
    const validKeyGen = generateNovaProjectApiKey(API_KEY_PEPPER, 'live');
    validRawProjectKey = validKeyGen.plaintext;
    await dbConn.db.insert(projectApiKeys).values({
      projectId: testProjectId,
      ownerUserId: testUserId,
      name: 'Primary Gateway Key',
      keyHash: validKeyGen.keyHash,
      keyPrefix: validKeyGen.keyPrefix,
      keyLast4: validKeyGen.keyLast4,
      status: 'active',
    });

    // Seed revoked Project API Key
    const revokedKeyGen = generateNovaProjectApiKey(API_KEY_PEPPER, 'live');
    revokedRawProjectKey = revokedKeyGen.plaintext;
    await dbConn.db.insert(projectApiKeys).values({
      projectId: testProjectId,
      ownerUserId: testUserId,
      name: 'Revoked Gateway Key',
      keyHash: revokedKeyGen.keyHash,
      keyPrefix: revokedKeyGen.keyPrefix,
      keyLast4: revokedKeyGen.keyLast4,
      status: 'revoked',
    });

    // Seed rate-limited Project API Key (rpmOverride: 2)
    const rateLimitedKeyGen = generateNovaProjectApiKey(API_KEY_PEPPER, 'live');
    rateLimitedRawProjectKey = rateLimitedKeyGen.plaintext;
    await dbConn.db.insert(projectApiKeys).values({
      projectId: testProjectId,
      ownerUserId: testUserId,
      name: 'Rate-Limited Key',
      keyHash: rateLimitedKeyGen.keyHash,
      keyPrefix: rateLimitedKeyGen.keyPrefix,
      keyLast4: rateLimitedKeyGen.keyLast4,
      rpmOverride: 2,
      status: 'active',
    });

    // Query seeded providers
    const provRows = extractRows<{ id: string; slug: string }>(
      await dbConn.db.select({ id: providers.id, slug: providers.slug }).from(providers),
    );
    const openaiProv = provRows.find((p) => p.slug === 'openai');
    const geminiProv = provRows.find((p) => p.slug === 'gemini');
    const groqProv = provRows.find((p) => p.slug === 'groq');

    // Seed OpenAI credential
    const openaiCredId = crypto.randomUUID();
    const encryptedOpenai = encryptCredentialSecret({
      plaintext: 'sk-test-live-openai-key-abc12345',
      projectId: testProjectId,
      credentialId: openaiCredId,
      providerSlug: 'openai',
      keyring: kekKeyring,
    });
    await dbConn.db.insert(providerCredentials).values({
      id: openaiCredId,
      projectId: testProjectId,
      ownerUserId: testUserId,
      providerId: openaiProv!.id,
      label: 'Production OpenAI Key',
      keyMask: 'sk-test-...2345',
      encryptedSecret: encryptedOpenai.encryptedSecret,
      wrappedDek: encryptedOpenai.wrappedDek,
      keyVersion: encryptedOpenai.keyVersion,
      secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, testProjectId, 'openai', 'sk-test-live-openai-key-abc12345'),
      fingerprintVersion: 1,
      status: 'active',
    });

    // Seed Gemini credential
    const geminiCredId = crypto.randomUUID();
    const encryptedGemini = encryptCredentialSecret({
      plaintext: 'AIzaSy-test-gemini-key-xyz98765',
      projectId: testProjectId,
      credentialId: geminiCredId,
      providerSlug: 'gemini',
      keyring: kekKeyring,
    });
    await dbConn.db.insert(providerCredentials).values({
      id: geminiCredId,
      projectId: testProjectId,
      ownerUserId: testUserId,
      providerId: geminiProv!.id,
      label: 'Production Gemini Key',
      keyMask: 'AIza...8765',
      encryptedSecret: encryptedGemini.encryptedSecret,
      wrappedDek: encryptedGemini.wrappedDek,
      keyVersion: encryptedGemini.keyVersion,
      secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, testProjectId, 'gemini', 'AIzaSy-test-gemini-key-xyz98765'),
      fingerprintVersion: 1,
      status: 'active',
    });

    // Seed Groq credential in an API Group
    const groqCredId = crypto.randomUUID();
    const encryptedGroq = encryptCredentialSecret({
      plaintext: 'gsk-test-groq-key-777888',
      projectId: testProjectId,
      credentialId: groqCredId,
      providerSlug: 'groq',
      keyring: kekKeyring,
    });
    await dbConn.db.insert(providerCredentials).values({
      id: groqCredId,
      projectId: testProjectId,
      ownerUserId: testUserId,
      providerId: groqProv!.id,
      label: 'Production Groq Key',
      keyMask: 'gsk-...7888',
      encryptedSecret: encryptedGroq.encryptedSecret,
      wrappedDek: encryptedGroq.wrappedDek,
      keyVersion: encryptedGroq.keyVersion,
      secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, testProjectId, 'groq', 'gsk-test-groq-key-777888'),
      fingerprintVersion: 1,
      status: 'active',
    });

    // Create an API Group for Groq
    const [groupRecord] = extractRows<{ id: string }>(
      await dbConn.db
        .insert(apiGroups)
        .values({
          projectId: testProjectId,
          ownerUserId: testUserId,
          name: 'Fast Inference Group',
          isEnabled: true,
          priorityTier: 1,
          weight: 100,
        })
        .returning({ id: apiGroups.id }),
    );
    await dbConn.db.insert(groupCredentials).values({
      projectId: testProjectId,
      ownerUserId: testUserId,
      groupId: groupRecord!.id,
      credentialId: groqCredId,
      isEnabled: true,
      weight: 100,
    });
  });

  afterAll(async () => {
    await redis.quit().catch(() => undefined);
    await dbConn.close().catch(() => undefined);
  });

  afterEach(() => {
    customFetchHandler = null;
  });

  describe('Authentication & Authorization Security', () => {
    it('rejects unauthenticated requests with 401 UNAUTHORIZED', async () => {
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hi' }],
        });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_API_KEY');
    });

    it('rejects invalid or forged Project API keys with 401 UNAUTHORIZED', async () => {
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', 'Bearer nova_pk_live_forged_random_key_that_does_not_exist')
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hi' }],
        });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_API_KEY');
    });

    it('rejects revoked Project API keys with 401 API_KEY_REVOKED', async () => {
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${revokedRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hi' }],
        });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('API_KEY_REVOKED');
    });

    it('authenticates valid key via x-goog-api-key header on Gemini endpoints', async () => {
      const res = await request(gwApp)
        .post('/v1beta/models/gemini-1.5-flash:generateContent')
        .set('x-goog-api-key', validRawProjectKey)
        .send({
          contents: [{ parts: [{ text: 'Hello Gemini!' }] }],
        });

      expect(res.status).toBe(200);
      expect(res.body.candidates[0].content.parts[0].text).toBe('Gemini native response successful.');
    });
  });

  describe('Model Catalog Endpoint (GET /v1/models)', () => {
    it('returns standard OpenAI catalog response', async () => {
      const res = await request(gwApp)
        .get('/v1/models')
        .set('Authorization', `Bearer ${validRawProjectKey}`);

      expect(res.status).toBe(200);
      expect(res.body.object).toBe('list');
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBeGreaterThan(0);

      const modelIds = res.body.data.map((m: { id: string }) => m.id);
      expect(modelIds).toContain('gpt-4o');
      expect(modelIds).toContain('gemini-1.5-flash');
      expect(modelIds).toContain('llama-3.3-70b-versatile');
    });
  });

  describe('OpenAI-Compatible Chat Completions (POST /v1/chat/completions)', () => {
    it('executes non-streaming request against OpenAI and records telemetry', async () => {
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Explain zero-leakage encryption.' }],
          temperature: 0.7,
        });

      expect(res.status).toBe(200);
      expect(res.body.id).toBe('chatcmpl-mock-openai-123');
      expect(res.body.object).toBe('chat.completion');
      expect(res.body.choices[0].message.content).toBe('OpenAI mock response successful.');
      expect(res.body.usage.total_tokens).toBe(23);

      // Verify ZERO credential leakage in response headers
      expect(res.headers['authorization']).toBeUndefined();
      expect(res.headers['x-goog-api-key']).toBeUndefined();
      expect(res.headers['x-provider-key']).toBeUndefined();

      // Verify request logged in DB within tenant session
      await new Promise((r) => setTimeout(r, 60));
      const logs = await withTenantTx(dbConn.db, testUserId, async (tx) => {
        return tx.select().from(gatewayRequests);
      });
      const openaiLog = logs.find((l) => l.requestedModel === 'gpt-4o');
      expect(openaiLog).toBeDefined();
      expect(openaiLog!.status).toBe('success');
      expect(openaiLog!.httpStatus).toBe(200);
      expect(openaiLog!.totalTokens).toBe(23);
    });

    it('executes request against Groq via API group assignment', async () => {
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'llama-3.3-70b-versatile',
          messages: [{ role: 'user', content: 'Hello Groq fast engine!' }],
        });

      expect(res.status).toBe(200);
      expect(res.body.id).toBe('chatcmpl-mock-groq-456');
      expect(res.body.choices[0].message.content).toBe('Groq mock response successful.');
      expect(res.body.usage.total_tokens).toBe(18);
    });

    it('executes real-time SSE streaming chat completion', async () => {
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Stream some code' }],
          stream: true,
        });

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      expect(res.text).toContain('data: {"id":"chatcmpl-stream-1"');
      expect(res.text).toContain('data: [DONE]');
    });

    it('returns 400 UNSUPPORTED_MODEL for non-existent model', async () => {
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'fake-unknown-model-xyz',
          messages: [{ role: 'user', content: 'Hi' }],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('UNSUPPORTED_MODEL');
    });
  });

  describe('Gemini-Native REST Interface', () => {
    it('executes Gemini streaming endpoint with SSE format', async () => {
      const res = await request(gwApp)
        .post('/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse')
        .set('x-goog-api-key', validRawProjectKey)
        .send({
          contents: [{ parts: [{ text: 'Stream Gemini haiku' }] }],
        });

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      expect(res.text).toContain('Gemini streaming chunk 1');
    });
  });

  describe('Control-Plane Usage & Requests Telemetry API', () => {
    it('returns project usage summary aggregated over recorded gateway requests', async () => {
      const { getProjectUsageSummary, listGatewayRequestsForProject } = await import('@nova/database');
      const summary = await getProjectUsageSummary(dbConn.db, testUserId, testProjectId);
      expect(summary.totalRequests).toBeGreaterThanOrEqual(1);
      expect(summary.successfulRequests).toBeGreaterThanOrEqual(1);
      expect(summary.totalTokens).toBeGreaterThan(0);

      const requestLogs = await listGatewayRequestsForProject(dbConn.db, testUserId, testProjectId, { limit: 10 });
      expect(requestLogs.requests.length).toBeGreaterThanOrEqual(1);
      expect(requestLogs.requests[0]?.projectId).toBe(testProjectId);
    });
  });

  describe('Rate Limiting Enforcement (BUG-02)', () => {
    it('enforces rpmLimit and returns 429 with Retry-After when exceeded', async () => {
      // 1st request -> 200 OK, remaining = 1
      const res1 = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${rateLimitedRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Ping 1' }],
        });
      expect(res1.status).toBe(200);
      expect(res1.headers['x-ratelimit-limit']).toBe('2');
      expect(res1.headers['x-ratelimit-remaining']).toBe('1');

      // 2nd request -> 200 OK, remaining = 0
      const res2 = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${rateLimitedRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Ping 2' }],
        });
      expect(res2.status).toBe(200);
      expect(res2.headers['x-ratelimit-limit']).toBe('2');
      expect(res2.headers['x-ratelimit-remaining']).toBe('0');

      // 3rd request -> 429 RATE_LIMIT_EXCEEDED
      const res3 = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${rateLimitedRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Ping 3' }],
        });
      expect(res3.status).toBe(429);
      expect(res3.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
      expect(res3.headers['retry-after']).toBe('60');
      expect(res3.headers['x-ratelimit-remaining']).toBe('0');
    });
  });

  describe('Invalid Credential Routing Exclusion (BUG-03)', () => {
    it('strictly excludes credentials marked validation_status = invalid from selection', async () => {
      // Create isolated project
      const [isoProj] = extractRows<{ id: string }>(
        await dbConn.db
          .insert(projects)
          .values({
            name: 'Isolated Invalid Credential Project',
            slug: 'iso-invalid-cred-proj',
            ownerUserId: testUserId,
          })
          .returning({ id: projects.id }),
      );

      // Create Project API Key for isoProj
      const isoKeyGen = generateNovaProjectApiKey(API_KEY_PEPPER, 'live');
      await dbConn.db.insert(projectApiKeys).values({
        projectId: isoProj!.id,
        ownerUserId: testUserId,
        name: 'Iso Key',
        keyHash: isoKeyGen.keyHash,
        keyPrefix: isoKeyGen.keyPrefix,
        keyLast4: isoKeyGen.keyLast4,
        status: 'active',
      });

      // Query openai provider
      const provRows = extractRows<{ id: string }>(
        await dbConn.db.select({ id: providers.id }).from(providers).where(eq(providers.slug, 'openai')),
      );

      // Insert an 'invalid' credential
      const credId = crypto.randomUUID();
      const enc = encryptCredentialSecret({
        plaintext: 'sk-invalid-key-testing',
        projectId: isoProj!.id,
        credentialId: credId,
        providerSlug: 'openai',
        keyring: buildKekKeyring(MASTER_KEK, {}, 1),
      });

      await dbConn.db.insert(providerCredentials).values({
        id: credId,
        projectId: isoProj!.id,
        ownerUserId: testUserId,
        providerId: provRows[0]!.id,
        label: 'Invalid Key',
        keyMask: 'sk-inv...',
        encryptedSecret: enc.encryptedSecret,
        wrappedDek: enc.wrappedDek,
        keyVersion: enc.keyVersion,
        secretFingerprint: computeCredentialFingerprint(FINGERPRINT_SECRET, isoProj!.id, 'openai', 'sk-invalid-key-testing'),
        fingerprintVersion: 1,
        status: 'active',
        validationStatus: 'invalid',
      });

      // Request chat completion -> should reject with 422 NO_ELIGIBLE_CREDENTIAL
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${isoKeyGen.plaintext}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Should not route to invalid credential' }],
        });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('NO_ELIGIBLE_CREDENTIAL');
    });
  });

  describe('Error Message Sanitization (BUG-04)', () => {
    it('sanitizes unexpected 500 errors and does NOT leak database or server internals to clients', async () => {
      customFetchHandler = async () => {
        throw new Error('FATAL: connection to PostgreSQL server at "10.0.0.1:5432" failed: connection refused');
      };

      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Trigger error' }],
        });

      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('INTERNAL_GATEWAY_ERROR');
      expect(res.body.error.message).toBe('An internal error occurred while processing the request.');
      expect(JSON.stringify(res.body)).not.toContain('PostgreSQL');
      expect(JSON.stringify(res.body)).not.toContain('10.0.0.1');
    });
  });

  describe('Malformed Group ID & Missing Group Credentials (BUG-05)', () => {
    it('rejects malformed non-UUID x-nova-group with 400 INVALID_REQUEST', async () => {
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .set('x-nova-group', 'not-a-valid-uuid-format')
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hi' }],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_REQUEST');
      expect(res.body.error.message).toContain('Group ID must be a valid UUID');
    });

    it('returns 404 GROUP_NOT_FOUND when requesting group with no eligible credentials', async () => {
      const randomUuid = crypto.randomUUID();
      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .set('x-nova-group', randomUuid)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Hi' }],
        });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('GROUP_NOT_FOUND');
    });
  });

  describe('SSE Streaming Error Propagation (BUG-06)', () => {
    it('writes SSE error chunk before closing connection when streaming fails', async () => {
      customFetchHandler = async () => {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: {"id":"c1","choices":[{"delta":{"content":"Hi"}}]}\n\n'));
            controller.error(new Error('Simulated upstream stream termination'));
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      };

      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'Stream error test' }],
          stream: true,
        });

      expect(res.headers['content-type']).toContain('text/event-stream');
      expect(res.text).toContain('"error"');
      expect(res.text).toContain('INTERNAL_GATEWAY_ERROR');
    });
  });

  describe('CORS Headers on Gateway (BUG-07)', () => {
    it('returns Access-Control-Allow-Origin header for browser cross-origin requests', async () => {
      const res = await request(gwApp)
        .get('/v1/health')
        .set('Origin', 'http://localhost:5173');

      expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });
  });

  describe('SSRF Upstream Redirect Guard', () => {
    it('rejects upstream 3xx redirect as UPSTREAM_REDIRECT_BLOCKED (502)', async () => {
      customFetchHandler = async () => {
        return new Response(null, {
          status: 302,
          headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
        });
      };

      const res = await request(gwApp)
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${validRawProjectKey}`)
        .send({
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'SSRF test' }],
        });

      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe('UPSTREAM_REDIRECT_BLOCKED');
    });
  });
});
