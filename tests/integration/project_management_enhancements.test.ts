import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiGroups,
  createPgliteTestDatabase,
  eq,
  listProjectKeyHashesForOwner,
  projectApiKeys,
  providerCredentials,
  runMigrations,
  type DatabaseConnection,
} from '@nova/database';
import { createLogger } from '@nova/observability';
import { InMemoryRedisClient, NovaRedisCache, type RedisStoreClient } from '@nova/redis';
import {
  buildFingerprintKeyring,
  buildKekKeyring,
} from '@nova/security';
import { createControlPlaneApp } from '../../apps/control-plane/src/app.js';
import type { ControlPlaneConfig } from '../../apps/control-plane/src/config.js';

const MASTER_KEK = 'enhancements-master-kek-32-chars-long!';
const API_KEY_PEPPER = 'enhancements-api-key-pepper-32-bytes!';
const FINGERPRINT_SECRET = 'enhancements-fingerprint-secret-32-chars!';
const SESSION_SECRET = 'enhancements-session-secret-32-chars-min!';

describe('Project Management & Advanced Features Integration Suite', () => {
  let dbConn: DatabaseConnection;
  let redis: RedisStoreClient;
  let cache: NovaRedisCache;
  let cpApp: ReturnType<typeof createControlPlaneApp>;

  let userAId: string;
  let userBId: string;
  let userACookie: string;
  let userBCookie: string;
  let userACsrfToken: string;
  let userBCsrfToken: string;

  let projectAId: string;
  let groupAId: string;
  let credAId: string;
  let credBId: string;
  let keyHashA: string;

  beforeAll(async () => {
    dbConn = await createPgliteTestDatabase();
    await runMigrations(dbConn);

    redis = new InMemoryRedisClient();
    cache = new NovaRedisCache(redis);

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

    // 1. Create User A
    const loginResA = await request(cpApp)
      .post('/api/cp/auth/dev-login')
      .send({ email: 'user.a@example.com', displayName: 'User A' });
    expect(loginResA.status).toBe(200);
    userAId = loginResA.body.user.id;
    userACsrfToken = loginResA.body.csrfToken;
    userACookie = loginResA.headers['set-cookie']![0]!;

    // 2. Create User B
    const loginResB = await request(cpApp)
      .post('/api/cp/auth/dev-login')
      .send({ email: 'user.b@example.com', displayName: 'User B' });
    expect(loginResB.status).toBe(200);
    userBId = loginResB.body.user.id;
    userBCsrfToken = loginResB.body.csrfToken;
    userBCookie = loginResB.headers['set-cookie']![0]!;

    // 3. Create Project A for User A
    const projRes = await request(cpApp)
      .post('/api/cp/projects')
      .set('Cookie', userACookie)
      .set('X-CSRF-Token', userACsrfToken)
      .send({
        name: 'Project Alpha',
        description: 'Primary project for testing advanced features',
        rpmLimit: 120,
      });
    expect(projRes.status).toBe(201);
    projectAId = projRes.body.project.id;

    // 4. Create Group A in Project A
    const groupRes = await request(cpApp)
      .post(`/api/cp/projects/${projectAId}/groups`)
      .set('Cookie', userACookie)
      .set('X-CSRF-Token', userACsrfToken)
      .send({
        name: 'Alpha Primary Pool',
        description: 'Initial group for Project Alpha',
        routingStrategy: 'health_priority',
        failoverEnabled: true,
        maxFailoverAttempts: 3,
      });
    expect(groupRes.status).toBe(201);
    groupAId = groupRes.body.group.id;

    // 5. Seed credentials for Project A via API
    const provRows = await dbConn.db.query.providers.findMany();
    const openAiProv = provRows.find((p) => p.slug === 'openai')!;
    const groqProv = provRows.find((p) => p.slug === 'groq')!;

    const credResA = await request(cpApp)
      .post(`/api/cp/projects/${projectAId}/credentials`)
      .set('Cookie', userACookie)
      .set('X-CSRF-Token', userACsrfToken)
      .send({
        providerId: openAiProv.id,
        label: 'OpenAI Main',
        apiKey: 'sk-openai-key-alpha-12345',
        validateOnSave: false,
      });
    expect(credResA.status).toBe(201);
    credAId = credResA.body.credential.id;

    const credResB = await request(cpApp)
      .post(`/api/cp/projects/${projectAId}/credentials`)
      .set('Cookie', userACookie)
      .set('X-CSRF-Token', userACsrfToken)
      .send({
        providerId: groqProv.id,
        label: 'Groq Secondary',
        apiKey: 'gsk-groq-key-alpha-67890',
        validateOnSave: false,
      });
    expect(credResB.status).toBe(201);
    credBId = credResB.body.credential.id;

    // 6. Issue a project API key and cache in Redis
    const keyRes = await request(cpApp)
      .post(`/api/cp/projects/${projectAId}/keys`)
      .set('Cookie', userACookie)
      .set('X-CSRF-Token', userACsrfToken)
      .send({
        name: 'Gateway Test Key',
        environment: 'live',
      });
    expect(keyRes.status).toBe(201);

    const hashes = await listProjectKeyHashesForOwner(dbConn.db, userAId, projectAId);
    expect(hashes.length).toBeGreaterThan(0);
    keyHashA = hashes[0]!;

    // Warm Redis cache for key
    await cache.setProjectKey(keyHashA, {
      keyId: keyRes.body.key.id,
      projectId: projectAId,
      keyStatus: 'active',
      keyExpiresAtIso: null,
      revokedAtIso: null,
      rpmOverride: null,
      projectStatus: 'active',
      projectRpmLimit: 120,
      userStatus: 'active',
    });
  });

  afterAll(async () => {
    await dbConn.close();
  });

  describe('Feature 3: Export Configuration', () => {
    it('exports project configuration as sanitized JSON with zero secrets', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/export?format=json`)
        .set('Cookie', userACookie);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.headers['content-disposition']).toContain(`attachment; filename="project-${projectAId}-config.json"`);

      const data = res.body;
      expect(data.version).toBe(1);
      expect(data.project.name).toBe('Project Alpha');
      expect(data.project.rpmLimit).toBe(120);

      // Verify groups
      expect(data.apiGroups).toHaveLength(1);
      expect(data.apiGroups[0].name).toBe('Alpha Primary Pool');
      expect(data.apiGroups[0].routingStrategy).toBe('health_priority');

      // Verify credentials metadata: NO secrets or encrypted blobs
      expect(data.credentialsMetadata).toHaveLength(2);
      const labels = data.credentialsMetadata.map((c: { label: string }) => c.label);
      expect(labels).toContain('OpenAI Main');
      expect(labels).toContain('Groq Secondary');

      const raw = JSON.stringify(data);
      expect(raw).not.toContain('encryptedSecret');
      expect(raw).not.toContain('wrappedDek');
      expect(raw).not.toContain('secretFingerprint');
      expect(raw).not.toContain('keyMask');
    });

    it('exports project configuration as CSV', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/export?format=csv`)
        .set('Cookie', userACookie);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toContain('.csv');
      expect(res.text).toContain('project,"Project Alpha"');
      expect(res.text).toContain('group,"Alpha Primary Pool"');
      expect(res.text).toContain('credential,"openai","OpenAI Main"');
    });

    it('rejects cross-tenant export attempts (User B cannot export User A project)', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/export`)
        .set('Cookie', userBCookie);

      expect(res.status).toBe(404);
    });
  });

  describe('Feature 4: Project Clone / Duplication', () => {
    let clonedProjectId: string;

    it('clones project settings and API groups with new UUIDs and isolated ownership', async () => {
      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/clone`)
        .set('Cookie', userACookie)
        .set('X-CSRF-Token', userACsrfToken)
        .send({ name: 'Project Alpha (Cloned)' });

      expect(res.status).toBe(201);
      const cloned = res.body.project;
      expect(cloned.id).toBeDefined();
      expect(cloned.id).not.toBe(projectAId);
      expect(cloned.name).toBe('Project Alpha (Cloned)');
      expect(cloned.rpmLimit).toBe(120);
      clonedProjectId = cloned.id;

      // Verify cloned groups in DB
      const clonedGroupsRes = await request(cpApp)
        .get(`/api/cp/projects/${clonedProjectId}/groups`)
        .set('Cookie', userACookie);

      expect(clonedGroupsRes.status).toBe(200);
      expect(clonedGroupsRes.body.groups).toHaveLength(1);
      expect(clonedGroupsRes.body.groups[0].name).toBe('Alpha Primary Pool');
      expect(clonedGroupsRes.body.groups[0].id).not.toBe(groupAId);

      // Verify zero credentials were cloned
      const clonedCredsRes = await request(cpApp)
        .get(`/api/cp/projects/${clonedProjectId}/credentials`)
        .set('Cookie', userACookie);

      expect(clonedCredsRes.status).toBe(200);
      expect(clonedCredsRes.body.credentials).toHaveLength(0);
    });

    it('records project.cloned audit log entry', async () => {
      const auditRes = await request(cpApp)
        .get(`/api/cp/projects/${clonedProjectId}/audit-logs`)
        .set('Cookie', userACookie);

      expect(auditRes.status).toBe(200);
      const cloneEvent = auditRes.body.logs.find(
        (l: { action: string }) => l.action === 'project.cloned',
      );
      expect(cloneEvent).toBeDefined();
      expect(cloneEvent.metadataJson.sourceProjectId).toBe(projectAId);
    });

    it('rejects cross-tenant clone attempts', async () => {
      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/clone`)
        .set('Cookie', userBCookie)
        .set('X-CSRF-Token', userBCsrfToken)
        .send({ name: 'Steal Project' });

      expect(res.status).toBe(500); // Throws source project not found
    });
  });

  describe('Feature 2 & 8: Import Configuration Preview & Apply Engine', () => {
    it('previews configuration import detecting new groups and conflicts', async () => {
      const previewPayload = {
        format: 'json',
        conflictStrategy: 'skip',
        content: {
          version: 1,
          apiGroups: [
            {
              name: 'Alpha Primary Pool', // Duplicate of existing group
              description: 'Updated duplicate description',
              routingStrategy: 'latency_optimized',
            },
            {
              name: 'Imported Fallback Pool', // New group to create
              description: 'Brand new pool',
              priorityTier: 2,
              weight: 80,
              routingStrategy: 'weighted',
            },
          ],
          credentialsMetadata: [
            {
              providerSlug: 'openai',
              label: 'Imported OpenAI Label',
            },
            {
              providerSlug: 'nonexistent-custom-provider',
              label: 'Unknown Provider Label',
            },
          ],
        },
      };

      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/import/preview`)
        .set('Cookie', userACookie)
        .set('X-CSRF-Token', userACsrfToken)
        .send(previewPayload);

      expect(res.status).toBe(200);
      const preview = res.body.preview;
      expect(preview.valid).toBe(true);
      expect(preview.summary.groupsToCreate).toBe(1);
      expect(preview.summary.groupsToSkip).toBe(1);
      expect(preview.summary.credentialsMetadataCount).toBe(2);

      // Verify unrecognized provider warning
      expect(preview.warnings.some((w: string) => w.includes('nonexistent-custom-provider'))).toBe(
        true,
      );
    });

    it('applies configuration import creating new groups and updating on overwrite', async () => {
      const applyPayload = {
        format: 'json',
        conflictStrategy: 'overwrite',
        content: {
          version: 1,
          apiGroups: [
            {
              name: 'Alpha Primary Pool',
              description: 'Updated Alpha Pool Description',
              routingStrategy: 'latency_optimized',
              maxFailoverAttempts: 4,
            },
            {
              name: 'Newly Applied Group',
              description: 'Created by import',
              routingStrategy: 'weighted',
            },
          ],
        },
      };

      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/import/apply`)
        .set('Cookie', userACookie)
        .set('X-CSRF-Token', userACsrfToken)
        .send(applyPayload);

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.summary.groupsCreated).toBe(1);
      expect(res.body.summary.groupsUpdated).toBe(1);

      // Verify group was updated in DB
      const updatedGroupRes = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/groups`)
        .set('Cookie', userACookie);

      const alphaGroup = updatedGroupRes.body.groups.find(
        (g: { name: string }) => g.name === 'Alpha Primary Pool',
      );
      expect(alphaGroup.description).toBe('Updated Alpha Pool Description');
      expect(alphaGroup.routingStrategy).toBe('latency_optimized');
      expect(alphaGroup.maxFailoverAttempts).toBe(4);
    });

    it('rolls back all group changes atomically if an unexpected failure occurs midway through multi-group import', async () => {
      // Payload creates 'Atomic Rollback Group 1' first, then attempts to create a duplicate
      // 'Atomic Rollback Group 1' on the second item, triggering a DB unique constraint (23505)
      // failure midway through the loop.
      const failingPayload = {
        format: 'json',
        conflictStrategy: 'skip',
        content: {
          version: 1,
          apiGroups: [
            {
              name: 'Atomic Rollback Group 1',
              description: 'Should be rolled back when second group fails',
              routingStrategy: 'weighted',
            },
            {
              name: 'Atomic Rollback Group 1',
              description: 'Triggers mid-import unique constraint error',
              routingStrategy: 'health_priority',
            },
          ],
        },
      };

      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/import/apply`)
        .set('Cookie', userACookie)
        .set('X-CSRF-Token', userACsrfToken)
        .send(failingPayload);

      // Should fail with an error status (409 DuplicateGroupNameError or 500)
      expect(res.status).toBeGreaterThanOrEqual(400);

      // Verify 'Atomic Rollback Group 1' was NOT committed to the database
      const groupsRes = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/groups`)
        .set('Cookie', userACookie);

      expect(groupsRes.status).toBe(200);
      const leakedGroup = groupsRes.body.groups.find(
        (g: { name: string }) => g.name === 'Atomic Rollback Group 1',
      );
      expect(leakedGroup).toBeUndefined();
    });
  });

  describe('Feature 5: Bulk Management (Credentials & Groups)', () => {
    it('bulk disables credentials in project', async () => {
      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/credentials/bulk`)
        .set('Cookie', userACookie)
        .set('X-CSRF-Token', userACsrfToken)
        .send({
          credentialIds: [credAId, credBId],
          action: 'disable',
        });

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.result.updatedCount).toBe(2);
      expect(res.body.result.failedIds).toHaveLength(0);

      // Verify both credentials are now disabled in DB
      const credsRes = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/credentials`)
        .set('Cookie', userACookie);

      expect(credsRes.body.credentials.every((c: { status: string }) => c.status === 'disabled')).toBe(
        true,
      );
    });

    it('reports partial failure when non-existent or foreign credential IDs are included', async () => {
      const fakeUuid = crypto.randomUUID();
      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/credentials/bulk`)
        .set('Cookie', userACookie)
        .set('X-CSRF-Token', userACsrfToken)
        .send({
          credentialIds: [credAId, fakeUuid],
          action: 'enable',
        });

      expect(res.status).toBe(200);
      expect(res.body.result.updatedCount).toBe(1);
      expect(res.body.result.updatedIds).toContain(credAId);
      expect(res.body.result.failedIds).toContain(fakeUuid);
    });

    it('bulk updates API groups status and records audit log', async () => {
      const res = await request(cpApp)
        .post(`/api/cp/projects/${projectAId}/groups/bulk`)
        .set('Cookie', userACookie)
        .set('X-CSRF-Token', userACsrfToken)
        .send({
          groupIds: [groupAId],
          action: 'disable',
        });

      expect(res.status).toBe(200);
      expect(res.body.result.updatedCount).toBe(1);

      // Verify in DB
      const groupRes = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/groups`)
        .set('Cookie', userACookie);

      const target = groupRes.body.groups.find((g: { id: string }) => g.id === groupAId);
      expect(target.isEnabled).toBe(false);
    });
  });

  describe('Feature 7: Project Audit Logs & Activity History', () => {
    it('retrieves chronological audit history for project', async () => {
      const res = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/audit-logs?limit=20`)
        .set('Cookie', userACookie);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.logs)).toBe(true);
      expect(res.body.logs.length).toBeGreaterThan(0);

      const actions = res.body.logs.map((l: { action: string }) => l.action);
      expect(actions).toContain('project.created');
      expect(actions).toContain('config.imported');
      expect(actions).toContain('credential.bulk_updated');
      expect(actions).toContain('group.bulk_updated');
    });

    it('enforces tenant isolation on audit logs endpoint', async () => {
      expect(userBId).toBeDefined();
      const res = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}/audit-logs`)
        .set('Cookie', userBCookie);

      expect(res.status).toBe(200);
      expect(res.body.logs).toHaveLength(0); // User B sees 0 logs for User A's project
    });
  });

  describe('Feature 1: Delete Project', () => {
    it('rejects cross-tenant project deletion', async () => {
      const res = await request(cpApp)
        .delete(`/api/cp/projects/${projectAId}`)
        .set('Cookie', userBCookie)
        .set('X-CSRF-Token', userBCsrfToken);

      expect(res.status).toBe(404);
    });

    it('deletes project, cascades child entities, and invalidates Redis key cache', async () => {
      // Confirm key was cached in Redis before delete
      const cachedBefore = await cache.getProjectKey(keyHashA);
      expect(cachedBefore).not.toBeNull();

      const res = await request(cpApp)
        .delete(`/api/cp/projects/${projectAId}`)
        .set('Cookie', userACookie)
        .set('X-CSRF-Token', userACsrfToken);

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.project.id).toBe(projectAId);

      // Verify Redis cache key was purged
      const cachedAfter = await cache.getProjectKey(keyHashA);
      expect(cachedAfter).toBeNull();

      // Verify project is removed from DB
      const getRes = await request(cpApp)
        .get(`/api/cp/projects/${projectAId}`)
        .set('Cookie', userACookie);
      expect(getRes.status).toBe(404);

      // Verify child entities cascaded
      const credsInDb = await dbConn.db
        .select()
        .from(providerCredentials)
        .where(eq(providerCredentials.projectId, projectAId));
      expect(credsInDb).toHaveLength(0);

      const groupsInDb = await dbConn.db
        .select()
        .from(apiGroups)
        .where(eq(apiGroups.projectId, projectAId));
      expect(groupsInDb).toHaveLength(0);

      const keysInDb = await dbConn.db
        .select()
        .from(projectApiKeys)
        .where(eq(projectApiKeys.projectId, projectAId));
      expect(keysInDb).toHaveLength(0);
    });
  });
});
