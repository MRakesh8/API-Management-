import http from 'node:http';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertNonSuperuserDbRole,
  createPgDatabase,
  createPgliteTestDatabase,
  extractRows,
  getProviderBySlug,
  listActiveProviders,
  listModelsForProvider,
  projects,
  runMigrations,
  sql,
  withRoleTx,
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
import {
  createGoogleOidcProvider,
  type GoogleOidcProvider,
} from '../../apps/control-plane/src/oidcClient.js';

const SESSION_SECRET = 'roles-oauth-test-session-secret-min-32-chars!!';
const API_KEY_PEPPER = 'roles-oauth-test-api-key-pepper-min-32-chars!!';
const OAUTH_TX_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const GOOGLE_CLIENT_ID = 'roles-oauth-client.apps.googleusercontent.com';

describe('Database Role Permission Matrix & OAuth Callback Hardening', () => {
  let dbConn: DatabaseConnection;
  let redis: RedisStoreClient;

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
  });

  afterAll(async () => {
    await redis.quit().catch(() => undefined);
    await dbConn.close().catch(() => undefined);
  });

  it('enforces least-privilege SECURITY DEFINER EXECUTE grants and non-superuser role properties', async () => {
    // 1. Reject superuser connection check via assertNonSuperuserDbRole
    await expect(assertNonSuperuserDbRole(dbConn)).rejects.toThrow('Insecure database runtime role');

    // 2. Verify all 3 runtime roles are non-superuser and NOBYPASSRLS
    const roleRowsRes = await dbConn.db.execute(sql`
      SELECT rolname, rolsuper, rolbypassrls, rolinherit
      FROM pg_roles
      WHERE rolname IN ('nova_app', 'nova_cp_runtime', 'nova_gw_runtime')
      ORDER BY rolname ASC
    `);
    const roleRows = extractRows<{
      rolname: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolinherit: boolean;
    }>(roleRowsRes);

    expect(roleRows).toEqual([
      { rolname: 'nova_app', rolsuper: false, rolbypassrls: false, rolinherit: false },
      { rolname: 'nova_cp_runtime', rolsuper: false, rolbypassrls: false, rolinherit: false },
      { rolname: 'nova_gw_runtime', rolsuper: false, rolbypassrls: false, rolinherit: false },
    ]);

    // 3. Verify explicit function privilege matrix in PostgreSQL catalog
    const privRes = await dbConn.db.execute(sql`
      SELECT
        has_function_privilege('public', 'nova_auth_upsert_google_user(text,text,text,text,text,text,text,text,text,timestamptz)', 'EXECUTE') AS pub_upsert,
        has_function_privilege('public', 'nova_auth_lookup_session(text)', 'EXECUTE') AS pub_sess,
        has_function_privilege('public', 'nova_gateway_lookup_project_key(text)', 'EXECUTE') AS pub_gw_lookup,
        has_function_privilege('public', 'nova_gateway_touch_project_key(uuid)', 'EXECUTE') AS pub_gw_touch,
        has_function_privilege('nova_app', 'nova_auth_upsert_google_user(text,text,text,text,text,text,text,text,text,timestamptz)', 'EXECUTE') AS app_upsert,
        has_function_privilege('nova_app', 'nova_auth_lookup_session(text)', 'EXECUTE') AS app_sess,
        has_function_privilege('nova_app', 'nova_gateway_lookup_project_key(text)', 'EXECUTE') AS app_gw_lookup,
        has_function_privilege('nova_app', 'nova_gateway_touch_project_key(uuid)', 'EXECUTE') AS app_gw_touch,
        has_function_privilege('nova_cp_runtime', 'nova_auth_upsert_google_user(text,text,text,text,text,text,text,text,text,timestamptz)', 'EXECUTE') AS cp_upsert,
        has_function_privilege('nova_cp_runtime', 'nova_auth_lookup_session(text)', 'EXECUTE') AS cp_sess,
        has_function_privilege('nova_cp_runtime', 'nova_gateway_lookup_project_key(text)', 'EXECUTE') AS cp_gw_lookup,
        has_function_privilege('nova_cp_runtime', 'nova_gateway_touch_project_key(uuid)', 'EXECUTE') AS cp_gw_touch,
        has_function_privilege('nova_gw_runtime', 'nova_auth_upsert_google_user(text,text,text,text,text,text,text,text,text,timestamptz)', 'EXECUTE') AS gw_upsert,
        has_function_privilege('nova_gw_runtime', 'nova_auth_lookup_session(text)', 'EXECUTE') AS gw_sess,
        has_function_privilege('nova_gw_runtime', 'nova_gateway_lookup_project_key(text)', 'EXECUTE') AS gw_gw_lookup,
        has_function_privilege('nova_gw_runtime', 'nova_gateway_touch_project_key(uuid)', 'EXECUTE') AS gw_gw_touch,
        pg_has_role('nova_cp_runtime', 'nova_app', 'MEMBER') AS cp_member_of_app,
        pg_has_role('nova_gw_runtime', 'nova_app', 'MEMBER') AS gw_member_of_app
    `);
    const priv = extractRows<Record<string, boolean>>(privRes)[0]!;

    expect(priv['cp_member_of_app']).toBe(true);
    expect(priv['gw_member_of_app']).toBe(false);

    expect(priv['pub_upsert']).toBe(false);
    expect(priv['pub_sess']).toBe(false);
    expect(priv['pub_gw_lookup']).toBe(false);
    expect(priv['pub_gw_touch']).toBe(false);

    expect(priv['app_upsert']).toBe(false);
    expect(priv['app_sess']).toBe(false);
    expect(priv['app_gw_lookup']).toBe(false);
    expect(priv['app_gw_touch']).toBe(false);

    expect(priv['cp_upsert']).toBe(true);
    expect(priv['cp_sess']).toBe(true);
    expect(priv['cp_gw_lookup']).toBe(false);
    expect(priv['cp_gw_touch']).toBe(false);

    expect(priv['gw_upsert']).toBe(false);
    expect(priv['gw_sess']).toBe(false);
    expect(priv['gw_gw_lookup']).toBe(true);
    expect(priv['gw_gw_touch']).toBe(true);

    // 4. Verify search_path pinned and SECURITY DEFINER enabled on all SECURITY DEFINER routines
    const fnMetaRes = await dbConn.db.execute(sql`
      SELECT proname, prosecdef, proconfig
      FROM pg_proc
      WHERE proname IN (
        'nova_auth_upsert_google_user',
        'nova_auth_lookup_session',
        'nova_gateway_lookup_project_key',
        'nova_gateway_touch_project_key',
        'nova_gateway_lookup_project_status'
      )
      ORDER BY proname ASC
    `);
    const fnMeta = extractRows<{ proname: string; prosecdef: boolean; proconfig: string[] | null }>(
      fnMetaRes,
    );
    expect(fnMeta).toHaveLength(5);
    for (const fn of fnMeta) {
      expect(fn.prosecdef).toBe(true);
      expect(fn.proconfig?.some((entry) => entry.includes('search_path'))).toBe(true);
    }

    // 5. Runtime Execution Verification:
    // nova_cp_runtime cannot query tenant tables directly outside withTenantTx
    await expect(
      withRoleTx(dbConn.db, 'nova_cp_runtime', async (tx) => {
        return tx.select({ id: projects.id }).from(projects);
      }),
    ).rejects.toThrow();

    // nova_cp_runtime cannot execute Gateway key lookup
    await expect(
      withRoleTx(dbConn.db, 'nova_cp_runtime', async (tx) => {
        return tx.execute(sql`SELECT * FROM nova_gateway_lookup_project_key('missing')`);
      }),
    ).rejects.toThrow();

    // nova_gw_runtime cannot query projects, cannot SET ROLE nova_app, and cannot call auth lookup
    await expect(
      withRoleTx(dbConn.db, 'nova_gw_runtime', async (tx) => {
        return tx.select({ id: projects.id }).from(projects);
      }),
    ).rejects.toThrow();

    // Verify nova_gw_runtime session cannot escalate via SET ROLE nova_app on an isolated connection
    const escalationCheckConn = process.env['TEST_DATABASE_URL']
      ? createPgDatabase(process.env['TEST_DATABASE_URL'])
      : await createPgliteTestDatabase();
    try {
      await expect(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (escalationCheckConn.db as any).transaction(async (tx: any) => {
          await tx.execute(sql`SET LOCAL SESSION AUTHORIZATION nova_gw_runtime`);
          await tx.execute(sql`SET LOCAL ROLE nova_app`);
        }),
      ).rejects.toThrow();
    } finally {
      await escalationCheckConn.close();
    }

    await expect(
      withRoleTx(dbConn.db, 'nova_gw_runtime', async (tx) => {
        return tx.execute(sql`SELECT * FROM nova_auth_lookup_session('missing')`);
      }),
    ).rejects.toThrow();

    // nova_gw_runtime CAN invoke nova_gateway_lookup_project_key, and output omits owner_user_id
    const gwAllowed = await withRoleTx(dbConn.db, 'nova_gw_runtime', async (tx) => {
      return tx.execute(sql`SELECT * FROM nova_gateway_lookup_project_key('nonexistent-hash')`);
    });
    expect(extractRows(gwAllowed)).toEqual([]);

    const colsRes = await dbConn.db.execute(sql`
      SELECT pg_get_function_result(oid) AS result_sig
      FROM pg_proc
      WHERE proname = 'nova_gateway_lookup_project_key'
      LIMIT 1
    `);
    const resultSig = extractRows<{ result_sig: string }>(colsRes)[0]?.result_sig ?? '';
    expect(resultSig).not.toContain('owner_user_id');
    expect(resultSig).toContain('user_status');
  });

  it('enforces least-privilege for nova_gw_runtime on Phase 3 Gateway tables and SECURITY DEFINER routines', async () => {
    // 1. Direct table queries on providers, model_registry, group_credentials by nova_gw_runtime must FAIL with permission denied
    await expect(
      withRoleTx(dbConn.db, 'nova_gw_runtime', async (tx) => {
        return tx.execute(sql`SELECT * FROM providers LIMIT 1`);
      }),
    ).rejects.toThrow();

    await expect(
      withRoleTx(dbConn.db, 'nova_gw_runtime', async (tx) => {
        return tx.execute(sql`SELECT * FROM model_registry LIMIT 1`);
      }),
    ).rejects.toThrow();

    await expect(
      withRoleTx(dbConn.db, 'nova_gw_runtime', async (tx) => {
        return tx.execute(sql`SELECT * FROM group_credentials LIMIT 1`);
      }),
    ).rejects.toThrow();

    await expect(
      withRoleTx(dbConn.db, 'nova_gw_runtime', async (tx) => {
        return tx.execute(sql`SELECT * FROM provider_credentials LIMIT 1`);
      }),
    ).rejects.toThrow();

    // 2. Calling authorized SECURITY DEFINER functions succeeds without error
    const models = await withRoleTx(dbConn.db, 'nova_gw_runtime', async (tx) => {
      return tx.execute(sql`SELECT * FROM nova_gateway_list_models()`);
    });
    expect(Array.isArray(extractRows(models))).toBe(true);

    const credCheck = await withRoleTx(dbConn.db, 'nova_gw_runtime', async (tx) => {
      return tx.execute(sql`
        SELECT * FROM nova_gateway_select_eligible_credential(
          '00000000-0000-0000-0000-000000000000'::uuid,
          'gemini'
        )
      `);
    });
    expect(extractRows(credCheck)).toEqual([]);

    // 3. Verify nova_gateway_lookup_project_status privilege isolation and execution
    const pgStatusPrivRes = await dbConn.db.execute(sql`
      SELECT
        has_function_privilege('public', 'nova_gateway_lookup_project_status(uuid)', 'EXECUTE') AS pub_exec,
        has_function_privilege('nova_app', 'nova_gateway_lookup_project_status(uuid)', 'EXECUTE') AS app_exec,
        has_function_privilege('nova_cp_runtime', 'nova_gateway_lookup_project_status(uuid)', 'EXECUTE') AS cp_exec,
        has_function_privilege('nova_gw_runtime', 'nova_gateway_lookup_project_status(uuid)', 'EXECUTE') AS gw_exec
    `);
    const pgStatusPriv = extractRows<Record<string, boolean>>(pgStatusPrivRes)[0]!;
    expect(pgStatusPriv['pub_exec']).toBe(false);
    expect(pgStatusPriv['app_exec']).toBe(false);
    expect(pgStatusPriv['cp_exec']).toBe(false);
    expect(pgStatusPriv['gw_exec']).toBe(true);

    const pgStatusCheck = await withRoleTx(dbConn.db, 'nova_gw_runtime', async (tx) => {
      return tx.execute(sql`
        SELECT * FROM nova_gateway_lookup_project_status(
          '00000000-0000-0000-0000-000000000000'::uuid
        )
      `);
    });
    expect(extractRows(pgStatusCheck)).toEqual([]);

    // Positive-path verification: seed a user + project and verify nova_gw_runtime resolves status via SECURITY DEFINER
    const seededRes = await dbConn.db.execute(sql`
      WITH u AS (
        INSERT INTO users (email, display_name)
        VALUES ('pg-status-check@example.com', 'PG Status Checker')
        RETURNING id
      )
      INSERT INTO projects (owner_user_id, name, slug, rpm_limit)
      SELECT id, 'PG Status Project', 'pg-status-project', 120 FROM u
      RETURNING id
    `);
    const seededProjectId = extractRows<{ id: string }>(seededRes)[0]!.id;
    const pgStatusFound = await withRoleTx(dbConn.db, 'nova_gw_runtime', async (tx) => {
      return tx.execute(sql`
        SELECT project_id, project_status, project_rpm_limit, user_status
        FROM nova_gateway_lookup_project_status(${seededProjectId}::uuid)
      `);
    });
    expect(extractRows(pgStatusFound)).toEqual([
      {
        project_id: seededProjectId,
        project_status: 'active',
        project_rpm_limit: 120,
        user_status: 'active',
      },
    ]);

    // 4. Verify nova_cp_runtime can read global provider catalog via withRoleTx('nova_app')
    // while direct table queries as nova_cp_runtime still fail
    await expect(
      withRoleTx(dbConn.db, 'nova_cp_runtime', async (tx) => {
        return tx.execute(sql`SELECT * FROM providers LIMIT 1`);
      }),
    ).rejects.toThrow();

    const activeProviders = await withRoleTx(dbConn.db, 'nova_cp_runtime', async (tx) => {
      return listActiveProviders(tx);
    });
    expect(activeProviders.length).toBeGreaterThanOrEqual(3);

    const geminiProvider = await withRoleTx(dbConn.db, 'nova_cp_runtime', async (tx) => {
      return getProviderBySlug(tx, 'gemini');
    });
    expect(geminiProvider?.slug).toBe('gemini');

    const geminiModels = await withRoleTx(dbConn.db, 'nova_cp_runtime', async (tx) => {
      return listModelsForProvider(tx, geminiProvider!.id);
    });
    expect(geminiModels.length).toBeGreaterThanOrEqual(1);
  });

  it('hardens OAuth callbacks: clears tx cookie on errors, enforces token timeout, handles access_denied, and prevents duplicate-email 500s', async () => {
    const logger = createLogger({ service: 'oauth-hardening-test', level: 'silent' });
    const baseConfig: ControlPlaneConfig = {
      nodeEnv: 'test',
      port: 4000,
      databaseUrl: 'pglite',
      redisUrl: 'memory',
      appOrigin: 'http://localhost:5173',
      corsOrigins: ['http://localhost:5173'],
      sessionSecret: SESSION_SECRET,
      apiKeyPepper: API_KEY_PEPPER,
      oauthTxSecret: OAUTH_TX_SECRET,
      cookieSecure: false,
      googleClientId: GOOGLE_CLIENT_ID,
      googleClientSecret: 'secret',
      googleRedirectUri: 'http://localhost:5173/api/cp/auth/google/callback',
    };

    // Real local HTTP server simulating slow/failing Google OAuth token endpoint
    let serverBehavior: 'timeout' | 'http500' = 'http500';
    const tokenServer = http.createServer((_req, res) => {
      if (serverBehavior === 'timeout') {
        setTimeout(() => {
          res.statusCode = 200;
          res.end('{}');
        }, 400);
        return;
      }
      res.statusCode = 500;
      res.end(JSON.stringify({ error: 'internal_failure' }));
    });
    await new Promise<void>((resolve) => tokenServer.listen(0, '127.0.0.1', resolve));
    const tokenPort = (tokenServer.address() as { port: number }).port;

    try {
      const realHttpOidc = createGoogleOidcProvider(baseConfig, {
        tokenEndpointUrl: `http://127.0.0.1:${tokenPort}/token`,
        timeoutMs: 80,
      });

      const appWithHttpOidc = createControlPlaneApp({
        config: baseConfig,
        dbConn,
        redis,
        logger,
        oidcProvider: realHttpOidc,
        disableRateLimit: true,
      });

      // 1. User cancels Google consent -> clears nova_oauth_tx and redirects to /login?error=oauth_denied
      const deniedAgent = request.agent(appWithHttpOidc);
      await deniedAgent.get('/api/cp/auth/google/start').expect(302);
      const deniedCb = await deniedAgent
        .get('/api/cp/auth/google/callback?error=access_denied')
        .expect(302);
      expect(deniedCb.headers['location']).toBe('http://localhost:5173/login?error=oauth_denied');
      expect(String(deniedCb.headers['set-cookie'])).toContain('nova_oauth_tx=;');

      // 2. Upstream Google HTTP 500 -> returns controlled 502 OAUTH_EXCHANGE_FAILED and clears nova_oauth_tx
      serverBehavior = 'http500';
      const err500Agent = request.agent(appWithHttpOidc);
      const start500 = await err500Agent.get('/api/cp/auth/google/start').expect(302);
      const state500 = new URL(start500.headers['location'] as string).searchParams.get('state')!;
      const cb500 = await err500Agent
        .get(`/api/cp/auth/google/callback?code=bad&state=${encodeURIComponent(state500)}`)
        .expect(502);
      expect(cb500.body.error.code).toBe('OAUTH_EXCHANGE_FAILED');
      expect(String(cb500.headers['set-cookie'])).toContain('nova_oauth_tx=;');

      // 3. Upstream Google token endpoint timeout -> returns 504 OAUTH_TIMEOUT and clears nova_oauth_tx
      serverBehavior = 'timeout';
      const timeoutAgent = request.agent(appWithHttpOidc);
      const startTimeout = await timeoutAgent.get('/api/cp/auth/google/start').expect(302);
      const stateTimeout = new URL(
        startTimeout.headers['location'] as string,
      ).searchParams.get('state')!;
      const cbTimeout = await timeoutAgent
        .get(`/api/cp/auth/google/callback?code=slow&state=${encodeURIComponent(stateTimeout)}`)
        .expect(504);
      expect(cbTimeout.body.error.code).toBe('OAUTH_TIMEOUT');
      expect(String(cbTimeout.headers['set-cookie'])).toContain('nova_oauth_tx=;');

      // 4. Duplicate email under a different Google sub returns 409 ACCOUNT_EMAIL_CONFLICT (never 500, never auto-merges)
      const { publicKey, privateKey } = await generateKeyPair('RS256');
      const jwk = await exportJWK(publicKey);
      jwk.kid = 'conflict-kid';
      jwk.alg = 'RS256';
      const localJwks = createLocalJWKSet({ keys: [jwk] });

      let mockSub = 'google-sub-one';
      let mockIss = 'https://accounts.google.com';
      const conflictOidc: GoogleOidcProvider = {
        buildAuthUrl: realHttpOidc.buildAuthUrl,
        async exchangeAndVerifyIdToken({ expectedNonce }) {
          const jwt = await new SignJWT({
            sub: mockSub,
            email: 'shared-conflict@example.com',
            email_verified: true,
            name: 'Conflict Tester',
            nonce: expectedNonce,
          })
            .setProtectedHeader({ alg: 'RS256', kid: 'conflict-kid' })
            .setIssuer(mockIss)
            .setAudience(GOOGLE_CLIENT_ID)
            .setIssuedAt()
            .setExpirationTime('10m')
            .sign(privateKey);

          return verifyGoogleIdToken(jwt, {
            clientId: GOOGLE_CLIENT_ID,
            expectedNonce,
            getKey: localJwks,
          });
        },
      };

      const conflictApp = createControlPlaneApp({
        config: baseConfig,
        dbConn,
        redis,
        logger,
        oidcProvider: conflictOidc,
        disableRateLimit: true,
      });

      const firstAgent = request.agent(conflictApp);
      const s1 = await firstAgent.get('/api/cp/auth/google/start').expect(302);
      const st1 = new URL(s1.headers['location'] as string).searchParams.get('state')!;
      await firstAgent
        .get(`/api/cp/auth/google/callback?code=c1&state=${encodeURIComponent(st1)}`)
        .expect(302);

      // Different sub claiming same email -> 409 Conflict
      mockSub = 'google-sub-two';
      const secondAgent = request.agent(conflictApp);
      const s2 = await secondAgent.get('/api/cp/auth/google/start').expect(302);
      const st2 = new URL(s2.headers['location'] as string).searchParams.get('state')!;
      const cbConflict = await secondAgent
        .get(`/api/cp/auth/google/callback?code=c2&state=${encodeURIComponent(st2)}`)
        .expect(409);
      expect(cbConflict.body.error.code).toBe('ACCOUNT_EMAIL_CONFLICT');
      expect(String(cbConflict.headers['set-cookie'])).toContain('nova_oauth_tx=;');

      // Wrong issuer in callback fails verification and clears nova_oauth_tx
      mockIss = 'https://bad-issuer.example';
      const badIssAgent = request.agent(conflictApp);
      const s3 = await badIssAgent.get('/api/cp/auth/google/start').expect(302);
      const st3 = new URL(s3.headers['location'] as string).searchParams.get('state')!;
      const cbBadIss = await badIssAgent
        .get(`/api/cp/auth/google/callback?code=c3&state=${encodeURIComponent(st3)}`)
        .expect(500);
      expect(String(cbBadIss.headers['set-cookie'])).toContain('nova_oauth_tx=;');
    } finally {
      tokenServer.close();
    }
  });
});
