import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPgliteTestDatabase,
  createPgDatabase,
  extractRows,
  projects,
  projectApiKeys,
  runMigrations,
  sessions,
  sql,
  withGuestRlsTx,
  withTenantTx,
  type DatabaseConnection,
} from '@nova/database';
import { createLogger } from '@nova/observability';
import {
  createRedisClient,
  InMemoryRedisClient,
  type RedisStoreClient,
} from '@nova/redis';
import { verifyGoogleIdToken } from '@nova/security';
import { createControlPlaneApp } from '../../apps/control-plane/src/app.js';
import type { ControlPlaneConfig } from '../../apps/control-plane/src/config.js';
import type { GoogleOidcProvider } from '../../apps/control-plane/src/oidcClient.js';
import { createGatewayApp } from '../../apps/gateway/src/app.js';
import type { GatewayConfig } from '../../apps/gateway/src/config.js';

const SESSION_SECRET = 'integration-test-session-secret-min-32-chars!!';
const API_KEY_PEPPER = 'integration-test-api-key-pepper-min-32-chars!!';
const OAUTH_TX_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const GOOGLE_CLIENT_ID = 'test-nova-client.apps.googleusercontent.com';

describe('Guest-First Auth, Google OIDC, CSRF, RLS Isolation & Gateway API Key Auth', () => {
  let dbConn: DatabaseConnection;
  let redis: RedisStoreClient;
  let cpApp: ReturnType<typeof createControlPlaneApp>;
  let gwApp: ReturnType<typeof createGatewayApp>;

  let privateKey: CryptoKey;
  let localJwks: ReturnType<typeof createLocalJWKSet>;
  let nextMockIdentity: {
    sub: string;
    email: string;
    name: string;
    picture: string;
  };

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

    const kp = await generateKeyPair('RS256');
    privateKey = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey);
    jwk.kid = 'test-oidc-kid';
    jwk.alg = 'RS256';
    localJwks = createLocalJWKSet({ keys: [jwk] });

    nextMockIdentity = {
      sub: 'google-sub-alice',
      email: 'alice@example.com',
      name: 'Alice Architect',
      picture: 'https://example.com/alice.png',
    };

    const testOidcProvider: GoogleOidcProvider = {
      buildAuthUrl({ state, nonce, codeChallenge }) {
        const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        u.searchParams.set('state', state);
        u.searchParams.set('nonce', nonce);
        u.searchParams.set('code_challenge', codeChallenge);
        u.searchParams.set('client_id', GOOGLE_CLIENT_ID);
        return u.toString();
      },
      async exchangeAndVerifyIdToken({ expectedNonce }) {
        const signedToken = await new SignJWT({
          sub: nextMockIdentity.sub,
          email: nextMockIdentity.email,
          email_verified: true,
          name: nextMockIdentity.name,
          picture: nextMockIdentity.picture,
          nonce: expectedNonce,
        })
          .setProtectedHeader({ alg: 'RS256', kid: 'test-oidc-kid' })
          .setIssuer('https://accounts.google.com')
          .setAudience(GOOGLE_CLIENT_ID)
          .setIssuedAt()
          .setExpirationTime('10m')
          .sign(privateKey);

        return verifyGoogleIdToken(signedToken, {
          clientId: GOOGLE_CLIENT_ID,
          expectedNonce,
          getKey: localJwks,
        });
      },
    };

    const logger = createLogger({ service: 'integration-test', level: 'silent' });

    const cpConfig: ControlPlaneConfig = {
      nodeEnv: 'test',
      port: 4000,
      databaseUrl: 'unused-in-injected-db',
      redisUrl: 'unused-in-injected-redis',
      appOrigin: 'http://localhost:5173',
      corsOrigins: ['http://localhost:5173'],
      sessionSecret: SESSION_SECRET,
      apiKeyPepper: API_KEY_PEPPER,
      oauthTxSecret: OAUTH_TX_SECRET,
      cookieSecure: false,
      googleClientId: GOOGLE_CLIENT_ID,
      googleClientSecret: 'unused-in-test-oidc',
      googleRedirectUri: 'http://localhost:5173/api/cp/auth/google/callback',
    };

    const gwConfig: GatewayConfig = {
      nodeEnv: 'test',
      port: 4100,
      databaseUrl: 'unused',
      redisUrl: 'unused',
      apiKeyPepper: API_KEY_PEPPER,
    };

    cpApp = createControlPlaneApp({
      config: cpConfig,
      dbConn,
      redis,
      logger,
      oidcProvider: testOidcProvider,
      disableRateLimit: true,
    });

    gwApp = createGatewayApp({
      config: gwConfig,
      dbConn,
      redis,
      logger,
    });
  });

  afterAll(async () => {
    await redis.quit().catch(() => undefined);
    await dbConn.close().catch(() => undefined);
  });

  async function loginViaGoogle(
    agent: ReturnType<typeof request.agent>,
    identity: typeof nextMockIdentity,
    returnTo = '/projects?action=create',
  ) {
    nextMockIdentity = identity;
    const startRes = await agent
      .get(`/api/cp/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`)
      .expect(302);

    const authUrl = new URL(startRes.headers['location'] as string);
    const state = authUrl.searchParams.get('state')!;

    const callbackRes = await agent
      .get(`/api/cp/auth/google/callback?code=mock-auth-code&state=${encodeURIComponent(state)}`)
      .expect(302);

    const meRes = await agent.get('/api/cp/auth/me').expect(200);
    expect(meRes.body.authenticated).toBe(true);
    return {
      redirectLocation: callbackRes.headers['location'] as string,
      cookies: callbackRes.headers['set-cookie'],
      user: meRes.body.user as { id: string; email: string; displayName: string },
      csrfToken: meRes.body.csrfToken as string,
    };
  }

  it('allows guest access to public endpoints while keeping private endpoints locked', async () => {
    const pubOverview = await request(cpApp).get('/api/cp/public/overview').expect(200);
    expect(pubOverview.body.isDemoData).toBe(true);
    expect(pubOverview.body.demoGroupSnapshot.credentials.length).toBeGreaterThan(0);

    const cpHealth = await request(cpApp).get('/api/cp/health').expect(200);
    expect(cpHealth.body.db).toBe('up');
    expect(cpHealth.body.redis).toBe('up');

    const gwHealth = await request(gwApp).get('/v1/health').expect(200);
    expect(gwHealth.body.status).toBe('ok');

    const meGuest = await request(cpApp).get('/api/cp/auth/me').expect(200);
    expect(meGuest.body).toEqual({ authenticated: false, user: null, csrfToken: null });

    await request(cpApp).get('/api/cp/projects').expect(401);
    await request(cpApp)
      .post('/api/cp/projects')
      .send({ name: 'Unauthorized Project' })
      .expect(401);
    await request(cpApp).get('/api/cp/audit-logs').expect(401);
    await request(cpApp).post('/api/cp/auth/logout').expect(401);
  });

  it('rejects tampered OAuth state and neutralizes open-redirect returnTo values', async () => {
    const agent = request.agent(cpApp);
    const startEvil = await agent
      .get('/api/cp/auth/google/start?returnTo=https://evil.example/phish')
      .expect(302);

    const authUrl = new URL(startEvil.headers['location'] as string);
    const state = authUrl.searchParams.get('state')!;

    await agent
      .get('/api/cp/auth/google/callback?code=abc&state=wrong-state')
      .expect(400);

    // Failed callback clears nova_oauth_tx so the original state cannot be replayed
    await agent
      .get(`/api/cp/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`)
      .expect(400);

    // Fresh transaction verifies open-redirect returnTo is neutralized to /projects
    const freshEvil = await agent
      .get('/api/cp/auth/google/start?returnTo=https://evil.example/phish')
      .expect(302);
    const freshState = new URL(freshEvil.headers['location'] as string).searchParams.get('state')!;

    nextMockIdentity = {
      sub: 'google-sub-redirect-check',
      email: 'redir@example.com',
      name: 'Redirect Tester',
      picture: 'https://example.com/r.png',
    };
    const validCallback = await agent
      .get(`/api/cp/auth/google/callback?code=abc&state=${encodeURIComponent(freshState)}`)
      .expect(302);

    expect(validCallback.headers['location']).toBe('http://localhost:5173/projects');
  });

  it('enforces HttpOnly cookies, CSRF, multi-tenant isolation + RLS, logout, and Gateway key independence', async () => {
    const aliceAgent = request.agent(cpApp);
    const aliceLogin = await loginViaGoogle(
      aliceAgent,
      {
        sub: 'google-sub-alice',
        email: 'alice@example.com',
        name: 'Alice Architect',
        picture: 'https://example.com/alice.png',
      },
      '/projects?action=create',
    );

    // 1. Return-to-action preserved & HttpOnly cookie flags set
    expect(aliceLogin.redirectLocation).toBe('http://localhost:5173/projects?action=create');
    const cookieHeader = Array.isArray(aliceLogin.cookies)
      ? aliceLogin.cookies.join('; ')
      : String(aliceLogin.cookies);
    expect(cookieHeader).toContain('nova_sid=');
    expect(cookieHeader).toContain('HttpOnly');
    expect(cookieHeader).toContain('SameSite=Lax');

    // 2. CSRF protection required on state-changing mutations
    await aliceAgent
      .post('/api/cp/projects')
      .send({ name: 'Missing CSRF Project' })
      .expect(403);

    // 3. Manipulated ownerUserId rejected by strict Zod schema
    await aliceAgent
      .post('/api/cp/projects')
      .set('X-CSRF-Token', aliceLogin.csrfToken)
      .send({ name: 'Injected Owner', ownerUserId: '11111111-1111-4111-8111-111111111111' })
      .expect(400);

    // 4. Alice creates her Project & NOVA Project API Key
    const createProjRes = await aliceAgent
      .post('/api/cp/projects')
      .set('X-CSRF-Token', aliceLogin.csrfToken)
      .send({ name: 'Alice AI Gateway', description: 'Production project', rpmLimit: 120 })
      .expect(201);

    const aliceProjectId = createProjRes.body.project.id as string;

    const createKeyRes = await aliceAgent
      .post(`/api/cp/projects/${aliceProjectId}/keys`)
      .set('X-CSRF-Token', aliceLogin.csrfToken)
      .send({ name: 'Primary App Key', environment: 'live' })
      .expect(201);

    const key1Plaintext = createKeyRes.body.plaintextKey as string;
    const key1Id = createKeyRes.body.key.id as string;
    expect(key1Plaintext.startsWith('nova_pk_live_')).toBe(true);

    // Ensure subsequent GET /keys never returns plaintext or keyHash
    const listKeysRes = await aliceAgent
      .get(`/api/cp/projects/${aliceProjectId}/keys`)
      .expect(200);
    expect(listKeysRes.body.keys).toHaveLength(1);
    expect(listKeysRes.body.keys[0]).not.toHaveProperty('keyHash');
    expect(listKeysRes.body.keys[0]).not.toHaveProperty('plaintextKey');
    expect(JSON.stringify(listKeysRes.body)).not.toContain(key1Plaintext);

    // 5. User B (Bob) logs in independently and tries IDOR attacks against Alice's Project & Keys
    const bobAgent = request.agent(cpApp);
    const bobLogin = await loginViaGoogle(
      bobAgent,
      {
        sub: 'google-sub-bob',
        email: 'bob@example.com',
        name: 'Bob Competitor',
        picture: 'https://example.com/bob.png',
      },
      '/projects',
    );

    const bobProjects = await bobAgent.get('/api/cp/projects').expect(200);
    expect(bobProjects.body.projects).toEqual([]);

    await bobAgent.get(`/api/cp/projects/${aliceProjectId}`).expect(404);
    await bobAgent
      .patch(`/api/cp/projects/${aliceProjectId}`)
      .set('X-CSRF-Token', bobLogin.csrfToken)
      .send({ name: 'Stolen' })
      .expect(404);
    await bobAgent.get(`/api/cp/projects/${aliceProjectId}/keys`).expect(404);
    await bobAgent
      .post(`/api/cp/projects/${aliceProjectId}/keys`)
      .set('X-CSRF-Token', bobLogin.csrfToken)
      .send({ name: 'Stolen Key', environment: 'live' })
      .expect(404);
    await bobAgent
      .post(`/api/cp/projects/${aliceProjectId}/keys/${key1Id}/rotate`)
      .set('X-CSRF-Token', bobLogin.csrfToken)
      .expect(404);
    await bobAgent
      .delete(`/api/cp/projects/${aliceProjectId}/keys/${key1Id}`)
      .set('X-CSRF-Token', bobLogin.csrfToken)
      .expect(404);

    // Malformed UUID cannot bypass auth
    await bobAgent.get('/api/cp/projects/not-a-uuid').expect(400);

    // 6. Direct PostgreSQL RLS Proof (even without WHERE clause!)
    const bobDirectProjects = await withTenantTx(dbConn.db, bobLogin.user.id, async (tx) => {
      return tx.select({ id: projects.id }).from(projects);
    });
    expect(bobDirectProjects).toEqual([]);

    const bobDirectKeys = await withTenantTx(dbConn.db, bobLogin.user.id, async (tx) => {
      return tx.select({ id: projectApiKeys.id }).from(projectApiKeys);
    });
    expect(bobDirectKeys).toEqual([]);

    const guestDirectCount = await withGuestRlsTx(dbConn.db, async (tx) => {
      const res = await tx.execute(sql`SELECT count(*)::int AS cnt FROM projects`);
      return extractRows<{ cnt: number }>(res)[0]?.cnt ?? -1;
    });
    expect(guestDirectCount).toBe(0);

    const bobSessionsVisible = await withTenantTx(dbConn.db, bobLogin.user.id, async (tx) => {
      return tx.select({ userId: sessions.userId }).from(sessions);
    });
    expect(bobSessionsVisible.every((s: { userId: string }) => s.userId === bobLogin.user.id)).toBe(true);

    // 7. Gateway NOVA Project API Key auth works completely independently of Google browser login
    const gwBearerRes = await request(gwApp)
      .get('/v1/auth-check')
      .set('Authorization', `Bearer ${key1Plaintext}`)
      .expect(200);
    expect(gwBearerRes.body).toEqual({
      authenticated: true,
      projectId: aliceProjectId,
      keyId: key1Id,
      rpmLimit: 120,
    });

    await request(gwApp)
      .get('/v1/auth-check')
      .set('x-goog-api-key', key1Plaintext)
      .expect(200);

    await request(gwApp).get('/v1/auth-check').expect(401);

    // 8. Key rotation invalidates old key immediately on Gateway and issues working replacement
    const rotateRes = await aliceAgent
      .post(`/api/cp/projects/${aliceProjectId}/keys/${key1Id}/rotate`)
      .set('X-CSRF-Token', aliceLogin.csrfToken)
      .expect(201);

    const key2Plaintext = rotateRes.body.plaintextKey as string;
    const key2Id = rotateRes.body.key.id as string;
    expect(key2Plaintext).not.toBe(key1Plaintext);

    await request(gwApp)
      .get('/v1/auth-check')
      .set('Authorization', `Bearer ${key1Plaintext}`)
      .expect(401);

    const gwNewKeyRes = await request(gwApp)
      .get('/v1/auth-check')
      .set('Authorization', `Bearer ${key2Plaintext}`)
      .expect(200);
    expect(gwNewKeyRes.body.keyId).toBe(key2Id);

    // 9. Logout revokes Alice's browser session cleanly, while Gateway API Key continues working!
    await aliceAgent
      .post('/api/cp/auth/logout')
      .set('X-CSRF-Token', aliceLogin.csrfToken)
      .expect(200);

    await aliceAgent.get('/api/cp/projects').expect(401);
    const meAfterLogout = await aliceAgent.get('/api/cp/auth/me').expect(200);
    expect(meAfterLogout.body.authenticated).toBe(false);

    // External developer app continues working after owner logs out of dashboard!
    await request(gwApp)
      .get('/v1/auth-check')
      .set('Authorization', `Bearer ${key2Plaintext}`)
      .expect(200);

    // 10. Archiving project blocks Gateway key usage with 403
    const aliceReLogin = await loginViaGoogle(
      aliceAgent,
      {
        sub: 'google-sub-alice',
        email: 'alice@example.com',
        name: 'Alice Architect',
        picture: 'https://example.com/alice.png',
      },
      '/projects',
    );
    await aliceAgent
      .patch(`/api/cp/projects/${aliceProjectId}`)
      .set('X-CSRF-Token', aliceReLogin.csrfToken)
      .send({ status: 'archived' })
      .expect(200);

    const archivedCheck = await request(gwApp)
      .get('/v1/auth-check')
      .set('Authorization', `Bearer ${key2Plaintext}`)
      .expect(403);
    expect(archivedCheck.body.error.code).toBe('PROJECT_INACTIVE');

    await aliceAgent
      .delete(`/api/cp/projects/${aliceProjectId}/keys/${key2Id}`)
      .set('X-CSRF-Token', aliceReLogin.csrfToken)
      .expect(200);

    await request(gwApp)
      .get('/v1/auth-check')
      .set('Authorization', `Bearer ${key2Plaintext}`)
      .expect(401);
  });

  it('enforces key expiration, suspended user rejection, session IDOR, selective revocation, audit log isolation, debounced touch, and Gateway JSON errors', async () => {
    const alice1 = request.agent(cpApp);
    const alice2 = request.agent(cpApp);
    const bob = request.agent(cpApp);

    const aliceId = {
      sub: 'google-sub-sec-alice',
      email: 'sec.alice@example.com',
      name: 'Sec Alice',
      picture: 'https://example.com/sa.png',
    };
    const bobId = {
      sub: 'google-sub-sec-bob',
      email: 'sec.bob@example.com',
      name: 'Sec Bob',
      picture: 'https://example.com/sb.png',
    };

    await loginViaGoogle(alice1, aliceId, '/projects');
    const loginA2 = await loginViaGoogle(alice2, aliceId, '/projects');
    const loginB = await loginViaGoogle(bob, bobId, '/projects');

    // 1. Selective session revocation & Session IDOR check
    const aliceSessionsRes = await alice2.get('/api/cp/auth/sessions').expect(200);
    const aliceSessions = aliceSessionsRes.body.sessions as Array<{
      id: string;
      isCurrent: boolean;
      revokedAt: string | null;
    }>;
    const sessionA1 = aliceSessions.find((s) => !s.isCurrent && s.revokedAt === null);
    expect(sessionA1).toBeDefined();

    // Bob cannot revoke Alice's session
    await bob
      .delete(`/api/cp/auth/sessions/${sessionA1!.id}`)
      .set('X-CSRF-Token', loginB.csrfToken)
      .expect(404);

    // Invalid session UUID consistently returns INVALID_ID
    const invalidSessRes = await bob
      .delete('/api/cp/auth/sessions/not-a-uuid')
      .set('X-CSRF-Token', loginB.csrfToken)
      .expect(400);
    expect(invalidSessRes.body.error.code).toBe('INVALID_ID');

    // Alice revokes Session 1 via Session 2 -> Session 1 dies, Session 2 stays active
    await alice2
      .delete(`/api/cp/auth/sessions/${sessionA1!.id}`)
      .set('X-CSRF-Token', loginA2.csrfToken)
      .expect(200);
    await alice1.get('/api/cp/projects').expect(401);
    await alice2.get('/api/cp/projects').expect(200);

    // 2. Reject key creation with expiresAt in the past
    const projRes = await alice2
      .post('/api/cp/projects')
      .set('X-CSRF-Token', loginA2.csrfToken)
      .send({ name: 'Expiry & Suspension Project' })
      .expect(201);
    const projectId = projRes.body.project.id as string;

    await alice2
      .post(`/api/cp/projects/${projectId}/keys`)
      .set('X-CSRF-Token', loginA2.csrfToken)
      .send({
        name: 'Already Expired',
        environment: 'live',
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      })
      .expect(400);

    // 3. Create valid key with future expiry, verify debounced last_used_at touch, then test expiry
    const futureKeyRes = await alice2
      .post(`/api/cp/projects/${projectId}/keys`)
      .set('X-CSRF-Token', loginA2.csrfToken)
      .send({
        name: 'Short-Lived Key',
        environment: 'test',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })
      .expect(201);
    const shortKeyPlain = futureKeyRes.body.plaintextKey as string;
    const shortKeyId = futureKeyRes.body.key.id as string;

    await request(gwApp).get('/v1/auth-check').set('Authorization', `Bearer ${shortKeyPlain}`).expect(200);
    const debounceKeyVal = await redis.get(`nova:pk_touch:${shortKeyId}`);
    expect(debounceKeyVal).toBe('1');

    // Capture last_used_at after first debounced touch, then hit Gateway again inside 60s window
    await new Promise((r) => setTimeout(r, 30));
    const firstTouchRow = extractRows<{ last_used_at: string | Date | null }>(
      await dbConn.db.execute(sql`SELECT last_used_at FROM project_api_keys WHERE id = ${shortKeyId}::uuid`),
    )[0];
    await new Promise((r) => setTimeout(r, 30));
    await request(gwApp).get('/v1/auth-check').set('Authorization', `Bearer ${shortKeyPlain}`).expect(200);
    const secondTouchRow = extractRows<{ last_used_at: string | Date | null }>(
      await dbConn.db.execute(sql`SELECT last_used_at FROM project_api_keys WHERE id = ${shortKeyId}::uuid`),
    )[0];
    expect(String(secondTouchRow?.last_used_at)).toBe(String(firstTouchRow?.last_used_at));

    // Expire key in DB and clear key cache -> Gateway rejects with 401 API_KEY_EXPIRED
    await dbConn.db.execute(
      sql`UPDATE project_api_keys SET expires_at = now() - interval '5 minutes' WHERE id = ${shortKeyId}::uuid`,
    );
    const expiredHashRow = extractRows<{ key_hash: string }>(
      await dbConn.db.execute(sql`SELECT key_hash FROM project_api_keys WHERE id = ${shortKeyId}::uuid`),
    )[0]!;
    await redis.del(`nova:pk:${expiredHashRow.key_hash}`);

    const expiredRes = await request(gwApp)
      .get('/v1/auth-check')
      .set('Authorization', `Bearer ${shortKeyPlain}`)
      .expect(401);
    expect(expiredRes.body.error.code).toBe('API_KEY_EXPIRED');

    // 4. Audit log tenant isolation: Bob never sees Alice's audit events
    const bobAudits = await bob.get('/api/cp/audit-logs').expect(200);
    const bobAuditActors = (bobAudits.body.logs as Array<{ actorUserId: string }>).map(
      (l) => l.actorUserId,
    );
    expect(bobAuditActors.length).toBeGreaterThan(0);
    expect(bobAuditActors.every((actor) => actor === loginB.user.id)).toBe(true);

    // 5. Suspended user loses Gateway API key access immediately (403 USER_INACTIVE)
    const activeKeyRes = await alice2
      .post(`/api/cp/projects/${projectId}/keys`)
      .set('X-CSRF-Token', loginA2.csrfToken)
      .send({ name: 'Suspended Owner Test Key', environment: 'live' })
      .expect(201);
    const suspKeyPlain = activeKeyRes.body.plaintextKey as string;
    const suspKeyId = activeKeyRes.body.key.id as string;

    await dbConn.db.execute(
      sql`UPDATE users SET status = 'suspended' WHERE id = ${loginA2.user.id}::uuid`,
    );
    const suspHashRow = extractRows<{ key_hash: string }>(
      await dbConn.db.execute(sql`SELECT key_hash FROM project_api_keys WHERE id = ${suspKeyId}::uuid`),
    )[0]!;
    await redis.del(`nova:pk:${suspHashRow.key_hash}`);

    const suspendedGwRes = await request(gwApp)
      .get('/v1/auth-check')
      .set('Authorization', `Bearer ${suspKeyPlain}`)
      .expect(403);
    expect(suspendedGwRes.body.error.code).toBe('USER_INACTIVE');

    // 6. Gateway unexpected DB error returns structured JSON 500 without leaking secrets or stack traces
    const brokenDbConn: DatabaseConnection = {
      db: {
        execute: async () => {
          throw new Error('pg_connection_refused postgresql://secret:pass@db:5432');
        },
      } as unknown as DatabaseConnection['db'],
      rawRunner: { execSql: async () => undefined },
      ping: async () => false,
      close: async () => undefined,
    };
    const brokenGwApp = createGatewayApp({
      config: {
        nodeEnv: 'production',
        port: 4100,
        databaseUrl: 'unused',
        redisUrl: 'unused',
        apiKeyPepper: API_KEY_PEPPER,
      },
      dbConn: brokenDbConn,
      redis: new InMemoryRedisClient(),
      logger: createLogger({ service: 'broken-gw-test', level: 'silent' }),
    });

    const errGwRes = await request(brokenGwApp)
      .get('/v1/auth-check')
      .set('Authorization', `Bearer ${suspKeyPlain}`)
      .expect(500);
    expect(errGwRes.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected gateway error occurred.',
      },
    });
    expect(JSON.stringify(errGwRes.body)).not.toContain('postgresql://');
  });
});
