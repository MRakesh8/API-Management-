import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPgliteTestDatabase,
  createPgDatabase,
  extractRows,
  providers,
  runMigrations,
  type DatabaseConnection,
} from '@nova/database';
import { createLogger } from '@nova/observability';
import {
  createRedisClient,
  InMemoryRedisClient,
  type RedisStoreClient,
} from '@nova/redis';
import {
  buildFingerprintKeyring,
  buildKekKeyring,
} from '@nova/security';
import { createControlPlaneApp } from '../../apps/control-plane/src/app.js';
import type { ControlPlaneConfig } from '../../apps/control-plane/src/config.js';

const SESSION_SECRET = 'groups-creds-test-session-secret-min-32-chars!!';
const API_KEY_PEPPER = 'groups-creds-test-api-key-pepper-min-32-chars!!';
const OAUTH_TX_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const MASTER_KEK = 'groups-creds-master-kek-min-32-bytes-long!!';
const FINGERPRINT_SECRET_V1 = 'groups-creds-fingerprint-v1-secret-32-bytes!';
const FINGERPRINT_SECRET_V2 = 'groups-creds-fingerprint-v2-secret-32-bytes!';

describe('API Groups & Provider Credentials Integration Suite', () => {
  let dbConn: DatabaseConnection;
  let redis: RedisStoreClient;
  let app: ReturnType<typeof createControlPlaneApp>;
  let geminiProviderId: string;
  let openaiProviderId: string;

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
    const fingerprintKeyring = buildFingerprintKeyring(
      FINGERPRINT_SECRET_V1,
      { 2: FINGERPRINT_SECRET_V2 },
      1,
    );

    const cpConfig: ControlPlaneConfig = {
      nodeEnv: 'test',
      port: 4000,
      databaseUrl: 'unused',
      redisUrl: 'unused',
      appOrigin: 'http://localhost:5173',
      corsOrigins: ['http://localhost:5173'],
      sessionSecret: SESSION_SECRET,
      apiKeyPepper: API_KEY_PEPPER,
      oauthTxSecret: OAUTH_TX_SECRET,
      cookieSecure: false,
      googleClientId: 'mock-google-client-id',
      googleClientSecret: 'mock-google-client-secret',
      googleRedirectUri: 'http://localhost:5173/api/cp/auth/google/callback',
      masterKek: MASTER_KEK,
      masterKekVersion: 1,
      credentialFingerprintSecret: FINGERPRINT_SECRET_V1,
      credentialFingerprintCurrentVersion: 1,
      kekKeyring,
      fingerprintKeyring,
    };

    app = createControlPlaneApp({
      config: cpConfig,
      dbConn,
      redis,
      logger: createLogger({ service: 'cp-integration-test', level: 'silent' }),
      disableRateLimit: true,
    });

    // Fetch seeded provider IDs
    const provRows = extractRows<{ id: string; slug: string }>(
      await dbConn.db.select().from(providers),
    );
    const gemini = provRows.find((p) => p.slug === 'gemini');
    const openai = provRows.find((p) => p.slug === 'openai');
    if (!gemini || !openai) {
      throw new Error('Seed providers not found in database.');
    }
    geminiProviderId = gemini.id;
    openaiProviderId = openai.id;
  });

  afterAll(async () => {
    await redis.quit().catch(() => undefined);
    await dbConn.close().catch(() => undefined);
  });

  async function createSession(agent: ReturnType<typeof request.agent>, email: string, name: string) {
    const res = await agent
      .post('/api/cp/auth/dev-login')
      .send({ email, displayName: name })
      .expect(200);
    return {
      userId: res.body.user.id as string,
      csrfToken: res.body.csrfToken as string,
    };
  }

  it('provides public provider catalog without authentication (guest-first)', async () => {
    const res = await request(app).get('/api/cp/public/providers').expect(200);
    expect(res.body.providers).toBeInstanceOf(Array);
    expect(res.body.providers.length).toBeGreaterThanOrEqual(3);

    const slugs = res.body.providers.map((p: { slug: string }) => p.slug);
    expect(slugs).toContain('gemini');
    expect(slugs).toContain('openai');
    expect(slugs).toContain('groq');

    const gemini = res.body.providers.find((p: { slug: string }) => p.slug === 'gemini');
    expect(gemini.supportsValidation).toBe(true);
  });

  it('enforces authentication and CSRF on credential operations', async () => {
    await request(app)
      .get('/api/cp/projects/00000000-0000-0000-0000-000000000000/credentials')
      .expect(401);

    const agent = request.agent(app);
    await createSession(agent, 'user-no-csrf@example.com', 'No CSRF');

    // POST without CSRF header should fail with 403
    await agent
      .post('/api/cp/projects/00000000-0000-0000-0000-000000000000/credentials')
      .send({
        providerId: geminiProviderId,
        label: 'Test Key',
        apiKey: 'AIzaSyMockKeyForTesting1234567890',
        validateOnSave: false,
      })
      .expect(403);
  });

  it('manages credential lifecycle, multi-version duplicate checks, and OCC rotation', async () => {
    const agent = request.agent(app);
    const { csrfToken } = await createSession(agent, 'cred-owner@example.com', 'Cred Owner');

    // 1. Create a project
    const projRes = await agent
      .post('/api/cp/projects')
      .set('X-CSRF-Token', csrfToken)
      .send({ name: 'Credential Vault Project' })
      .expect(201);
    const projectId = projRes.body.project.id as string;

    // 2. Create Gemini Credential #1 (with validateOnSave: false so probe is not triggered in test)
    const rawKey1 = 'AIzaSyMockKeySecretAlpha1234567890';
    const createRes1 = await agent
      .post(`/api/cp/projects/${projectId}/credentials`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        providerId: geminiProviderId,
        label: 'Gemini Primary Key',
        apiKey: rawKey1,
        quotaScopeTag: 'test-quota-scope',
        validateOnSave: false,
      })
      .expect(201);

    const cred1 = createRes1.body.credential;
    expect(cred1.id).toBeDefined();
    expect(cred1.label).toBe('Gemini Primary Key');
    expect(cred1.providerSlug).toBe('gemini');
    expect(cred1.keyMask).toContain('...');
    expect(cred1.status).toBe('active');
    expect(cred1.validationStatus).toBe('untested');
    expect(cred1.secretVersion).toBe(1);
    // Plaintext key MUST NOT be present in response
    expect(JSON.stringify(createRes1.body)).not.toContain(rawKey1);

    // 3. Duplicate prevention: submitting the exact same key in the same project must fail with 409
    const dupRes = await agent
      .post(`/api/cp/projects/${projectId}/credentials`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        providerId: geminiProviderId,
        label: 'Gemini Duplicate Attempt',
        apiKey: rawKey1,
        validateOnSave: false,
      })
      .expect(409);
    expect(dupRes.body.error.code).toBe('DUPLICATE_CREDENTIAL');

    // 4. Update administrative metadata (status toggle)
    const patchRes = await agent
      .patch(`/api/cp/projects/${projectId}/credentials/${cred1.id}`)
      .set('X-CSRF-Token', csrfToken)
      .send({ status: 'disabled', label: 'Gemini Primary Key (Disabled)' })
      .expect(200);
    expect(patchRes.body.credential.status).toBe('disabled');
    expect(patchRes.body.credential.label).toBe('Gemini Primary Key (Disabled)');

    // 5. Rotate secret: increments secret_version to 2 and updates mask
    const rawKey1Rotated = 'AIzaSyMockKeySecretBeta0987654321';
    const rotateRes = await agent
      .post(`/api/cp/projects/${projectId}/credentials/${cred1.id}/rotate`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        apiKey: rawKey1Rotated,
        validateOnRotate: false,
        expectedSecretVersion: 1,
      })
      .expect(200);

    expect(rotateRes.body.credential.secretVersion).toBe(2);
    // User status must NOT be modified by rotation
    expect(rotateRes.body.credential.status).toBe('disabled');
    expect(JSON.stringify(rotateRes.body)).not.toContain(rawKey1Rotated);

    // 6. OCC: Attempting rotation with stale secretVersion (1 instead of 2) must fail with 409
    const staleRotateRes = await agent
      .post(`/api/cp/projects/${projectId}/credentials/${cred1.id}/rotate`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        apiKey: 'AIzaSyMockKeySecretGamma1122334455',
        validateOnRotate: false,
        expectedSecretVersion: 1,
      })
      .expect(409);
    expect(staleRotateRes.body.error.code).toBe('CONCURRENT_MODIFICATION');

    // 7. Delete credential
    await agent
      .delete(`/api/cp/projects/${projectId}/credentials/${cred1.id}`)
      .set('X-CSRF-Token', csrfToken)
      .expect(200);

    // Verify deleted
    await agent
      .get(`/api/cp/projects/${projectId}/credentials/${cred1.id}`)
      .expect(404);
  });

  it('manages API groups, composition calculation (empty -> same_provider -> mixed_provider), and assignment', async () => {
    const agent = request.agent(app);
    const { csrfToken } = await createSession(agent, 'group-owner@example.com', 'Group Owner');

    // 1. Create a project
    const projRes = await agent
      .post('/api/cp/projects')
      .set('X-CSRF-Token', csrfToken)
      .send({ name: 'Routing Groups Project' })
      .expect(201);
    const projectId = projRes.body.project.id as string;

    // 2. Create API Group
    const groupRes = await agent
      .post(`/api/cp/projects/${projectId}/groups`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        name: 'Hybrid Routing Pool',
        description: 'Multi-provider fallback group',
        priorityTier: 1,
        weight: 100,
      })
      .expect(201);

    const group = groupRes.body.group;
    expect(group.id).toBeDefined();
    expect(group.name).toBe('Hybrid Routing Pool');
    // Composition is initially empty
    expect(group.composition).toBe('empty');
    expect(group.credentialCount).toBe(0);

    // 3. Duplicate group name in same project fails with 409
    const dupGroupRes = await agent
      .post(`/api/cp/projects/${projectId}/groups`)
      .set('X-CSRF-Token', csrfToken)
      .send({ name: 'Hybrid Routing Pool' })
      .expect(409);
    expect(dupGroupRes.body.error.code).toBe('DUPLICATE_GROUP_NAME');

    // 4. Create two credentials: one Gemini, one OpenAI
    const credGeminiRes = await agent
      .post(`/api/cp/projects/${projectId}/credentials`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        providerId: geminiProviderId,
        label: 'Gemini Group Key 1',
        apiKey: 'AIzaSyGeminiGroupKeyMock11111111',
        validateOnSave: false,
      })
      .expect(201);
    const geminiCredId = credGeminiRes.body.credential.id as string;

    const credOpenAiRes = await agent
      .post(`/api/cp/projects/${projectId}/credentials`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        providerId: openaiProviderId,
        label: 'OpenAI Group Key 1',
        apiKey: 'sk-proj-OpenAiGroupKeyMock22222222',
        validateOnSave: false,
      })
      .expect(201);
    const openAiCredId = credOpenAiRes.body.credential.id as string;

    // 5. Assign Gemini credential -> composition becomes 'same_provider'
    await agent
      .post(`/api/cp/projects/${projectId}/groups/${group.id}/credentials`)
      .set('X-CSRF-Token', csrfToken)
      .send({ credentialId: geminiCredId, weight: 100 })
      .expect(201);

    const listRes1 = await agent
      .get(`/api/cp/projects/${projectId}/groups/${group.id}`)
      .expect(200);
    expect(listRes1.body.group.composition).toBe('same_provider');
    expect(listRes1.body.group.credentialCount).toBe(1);

    // 6. Assign OpenAI credential -> composition becomes 'mixed_provider'
    await agent
      .post(`/api/cp/projects/${projectId}/groups/${group.id}/credentials`)
      .set('X-CSRF-Token', csrfToken)
      .send({ credentialId: openAiCredId, weight: 50 })
      .expect(201);

    const listRes2 = await agent
      .get(`/api/cp/projects/${projectId}/groups/${group.id}`)
      .expect(200);
    expect(listRes2.body.group.composition).toBe('mixed_provider');
    expect(listRes2.body.group.credentialCount).toBe(2);

    // 7. Unassign OpenAI credential -> composition reverts to 'same_provider'
    await agent
      .delete(`/api/cp/projects/${projectId}/groups/${group.id}/credentials/${openAiCredId}`)
      .set('X-CSRF-Token', csrfToken)
      .expect(200);

    const listRes3 = await agent
      .get(`/api/cp/projects/${projectId}/groups/${group.id}`)
      .expect(200);
    expect(listRes3.body.group.composition).toBe('same_provider');
    expect(listRes3.body.group.credentialCount).toBe(1);

    // 8. Delete group: cascades group_credentials without deleting vault credentials
    await agent
      .delete(`/api/cp/projects/${projectId}/groups/${group.id}`)
      .set('X-CSRF-Token', csrfToken)
      .expect(200);

    // Verify vault credential still exists
    await agent
      .get(`/api/cp/projects/${projectId}/credentials/${geminiCredId}`)
      .expect(200);
  });

  it('strictly enforces multi-tenant RLS isolation on groups and credentials', async () => {
    // User A
    const agentA = request.agent(app);
    const userA = await createSession(agentA, 'tenant-a@example.com', 'Tenant A');
    const projARes = await agentA
      .post('/api/cp/projects')
      .set('X-CSRF-Token', userA.csrfToken)
      .send({ name: "Tenant A's Project" })
      .expect(201);
    const projAId = projARes.body.project.id as string;

    const credARes = await agentA
      .post(`/api/cp/projects/${projAId}/credentials`)
      .set('X-CSRF-Token', userA.csrfToken)
      .send({
        providerId: geminiProviderId,
        label: "Tenant A's Secret Key",
        apiKey: 'AIzaSyTenantASecretKey0000000001',
        validateOnSave: false,
      })
      .expect(201);
    const credAId = credARes.body.credential.id as string;

    const groupARes = await agentA
      .post(`/api/cp/projects/${projAId}/groups`)
      .set('X-CSRF-Token', userA.csrfToken)
      .send({ name: "Tenant A's Group" })
      .expect(201);
    const groupAId = groupARes.body.group.id as string;

    // User B
    const agentB = request.agent(app);
    const userB = await createSession(agentB, 'tenant-b@example.com', 'Tenant B');
    const projBRes = await agentB
      .post('/api/cp/projects')
      .set('X-CSRF-Token', userB.csrfToken)
      .send({ name: "Tenant B's Project" })
      .expect(201);
    const projBId = projBRes.body.project.id as string;

    // User B cannot list User A's credentials (returns empty array due to RLS)
    const listCredsRes = await agentB
      .get(`/api/cp/projects/${projAId}/credentials`)
      .expect(200);
    expect(listCredsRes.body.credentials).toEqual([]);

    // User B cannot view User A's credential by ID (404)
    await agentB
      .get(`/api/cp/projects/${projAId}/credentials/${credAId}`)
      .expect(404);

    // User B cannot update User A's credential (404)
    await agentB
      .patch(`/api/cp/projects/${projAId}/credentials/${credAId}`)
      .set('X-CSRF-Token', userB.csrfToken)
      .send({ label: 'Hacked Label' })
      .expect(404);

    // User B cannot list User A's groups (returns empty array due to RLS)
    const listGroupsRes = await agentB
      .get(`/api/cp/projects/${projAId}/groups`)
      .expect(200);
    expect(listGroupsRes.body.groups).toEqual([]);

    // User B cannot view User A's group by ID (404)
    await agentB
      .get(`/api/cp/projects/${projAId}/groups/${groupAId}`)
      .expect(404);

    // User B cannot assign User A's credential to User B's group
    const groupBRes = await agentB
      .post(`/api/cp/projects/${projBId}/groups`)
      .set('X-CSRF-Token', userB.csrfToken)
      .send({ name: "Tenant B's Group" })
      .expect(201);
    const groupBId = groupBRes.body.group.id as string;

    await agentB
      .post(`/api/cp/projects/${projBId}/groups/${groupBId}/credentials`)
      .set('X-CSRF-Token', userB.csrfToken)
      .send({ credentialId: credAId })
      .expect(404); // Foreign credential / cross-project isolation rejection -> returns 404 NOT_FOUND
  });
});
