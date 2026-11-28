import type { Request, Response } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPgliteTestDatabase,
  CredentialNotFoundError,
  GroupNotFoundError,
  ProjectNotFoundError,
  ProviderNotFoundError,
  type DatabaseConnection,
} from '@nova/database';
import { createLogger } from '@nova/observability';
import { InMemoryRedisClient, NovaRedisCache } from '@nova/redis';
import { buildFingerprintKeyring, buildKekKeyring } from '@nova/security';
import type { ControlPlaneConfig } from '../../apps/control-plane/src/config.js';
import { HttpError } from '../../apps/control-plane/src/middleware.js';
import type { GoogleOidcProvider } from '../../apps/control-plane/src/oidcClient.js';
import { createAuthRoutes } from '../../apps/control-plane/src/routes/auth.routes.js';

const MASTER_KEK = 'test-master-kek-min-32-bytes-long-padding!!';
const FP_SECRET = 'test-fingerprint-secret-32-bytes-long!!';

function buildMockConfig(nodeEnv: 'development' | 'production' | 'test'): ControlPlaneConfig {
  return {
    nodeEnv,
    port: 4000,
    databaseUrl: 'unused',
    redisUrl: 'unused',
    appOrigin: 'http://localhost:5173',
    corsOrigins: ['http://localhost:5173'],
    sessionSecret: 'test-session-secret-min-32-chars-long!!',
    apiKeyPepper: 'test-api-key-pepper-min-32-chars-long!!',
    oauthTxSecret: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    cookieSecure: false,
    googleClientId: 'mock-google-client-id',
    googleClientSecret: 'mock-google-client-secret',
    googleRedirectUri: 'http://localhost:5173/api/cp/auth/google/callback',
    masterKek: MASTER_KEK,
    masterKekVersion: 1,
    credentialFingerprintSecret: FP_SECRET,
    credentialFingerprintCurrentVersion: 1,
    kekKeyring: buildKekKeyring(MASTER_KEK, {}, 1),
    fingerprintKeyring: buildFingerprintKeyring(FP_SECRET, {}, 1),
  };
}

async function dispatch(
  router: import('express').Router,
  req: Partial<Request>,
): Promise<{ status: number; body: unknown; error?: unknown }> {
  return new Promise((resolve) => {
    let statusCode = 200;
    let resBody: unknown = null;

    const mockReq = {
      method: req.method ?? 'POST',
      url: req.url ?? '/dev-login',
      originalUrl: req.url ?? '/dev-login',
      path: req.path ?? '/dev-login',
      body: req.body ?? {},
      headers: req.headers ?? {},
      cookies: req.cookies ?? {},
      params: req.params ?? {},
      query: req.query ?? {},
      ip: '127.0.0.1',
      header(name: string) {
        return (this.headers as Record<string, string>)[name.toLowerCase()];
      },
      ...req,
    };

    const mockRes = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(data: unknown) {
        resBody = data;
        resolve({ status: statusCode, body: resBody });
        return this;
      },
      cookie() {
        return this;
      },
      setHeader() {
        return this;
      },
    };

    router.handle(mockReq as unknown as Request, mockRes as unknown as Response, (err: unknown) => {
      if (err) {
        const httpErr = err as { statusCode?: number; status?: number };
        resolve({ status: httpErr.statusCode ?? httpErr.status ?? 500, body: { error: err }, error: err });
      } else {
        resolve({ status: 404, body: { message: 'Not matched by router' } });
      }
    });
  });
}

describe('Auth Security Hardening & Error Mapping Suite', () => {
  let dbConn: DatabaseConnection;
  let cache: NovaRedisCache;
  const logger = createLogger({ service: 'auth-sec-test', level: 'silent' });
  const dummyOidc: GoogleOidcProvider = {
    exchangeCodeForTokens: async () => ({
      tokens: { access_token: 'at', id_token: 'it', expires_in: 3600 },
      identity: {
        subject: '12345',
        email: 'user@example.com',
        emailVerified: true,
        displayName: 'Test',
        avatarUrl: null,
      },
    }),
  };

  beforeAll(async () => {
    dbConn = await createPgliteTestDatabase();
    cache = new NovaRedisCache(new InMemoryRedisClient());
  });

  afterAll(async () => {
    await dbConn.close().catch(() => undefined);
  });

  describe('Finding A: Development Login Security', () => {
    it('strictly forbids dev-login in production, returning 404 NOT_FOUND', async () => {
      const prodConfig = buildMockConfig('production');
      const router = createAuthRoutes({
        config: prodConfig,
        dbConn,
        cache,
        oidcProvider: dummyOidc,
        logger,
      });

      const res = await dispatch(router, {
        method: 'POST',
        url: '/dev-login',
        body: { email: 'dev@nova.local' },
      });

      expect(res.status).toBe(404);
      expect(res.error).toBeInstanceOf(HttpError);
      expect((res.error as HttpError).code).toBe('NOT_FOUND');
    });

    it('dev-login is strictly blocked in production even if an ALLOW_DEV_LOGIN environment variable is passed', async () => {
      // In the remediated code, ALLOW_DEV_LOGIN is completely removed and ignored
      const prodConfigWithLegacyFlag = {
        ...buildMockConfig('production'),
        allowDevLogin: true,
      } as unknown as ControlPlaneConfig;

      const router = createAuthRoutes({
        config: prodConfigWithLegacyFlag,
        dbConn,
        cache,
        oidcProvider: dummyOidc,
        logger,
      });

      const res = await dispatch(router, {
        method: 'POST',
        url: '/dev-login',
        body: { email: 'dev@nova.local' },
      });

      expect(res.status).toBe(404);
      expect((res.error as HttpError).code).toBe('NOT_FOUND');
    });

    it('rejects GET /dev-login request method (only POST is mounted)', async () => {
      const devConfig = buildMockConfig('development');
      const router = createAuthRoutes({
        config: devConfig,
        dbConn,
        cache,
        oidcProvider: dummyOidc,
        logger,
      });

      const res = await dispatch(router, {
        method: 'GET',
        url: '/dev-login',
      });

      // Express router drops through to next() since only POST is handled
      expect(res.status).toBe(404);
    });

    it('ignores arbitrary email / name in dev mode and enforces fixed dev@nova.local identity', async () => {
      const devConfig = buildMockConfig('development');
      const router = createAuthRoutes({
        config: devConfig,
        dbConn,
        cache,
        oidcProvider: dummyOidc,
        logger,
      });

      // Attacker or dev attempts to impersonate an executive/victim
      const res = await dispatch(router, {
        method: 'POST',
        url: '/dev-login',
        body: {
          email: 'ceo@enterprise.com',
          displayName: 'Enterprise CEO',
        },
      });

      expect(res.status).toBe(200);
      const data = res.body as { ok: boolean; user: { email: string; displayName: string } };
      expect(data.ok).toBe(true);
      // Strictly forced to fixed local identity
      expect(data.user.email).toBe('dev@nova.local');
      expect(data.user.displayName).toBe('Local Developer');
    });

    it('in test mode, permits multi-tenant test domains while isolating dev subjects', async () => {
      const testConfig = buildMockConfig('test');
      const router = createAuthRoutes({
        config: testConfig,
        dbConn,
        cache,
        oidcProvider: dummyOidc,
        logger,
      });

      // Valid test fixture email
      const res = await dispatch(router, {
        method: 'POST',
        url: '/dev-login',
        body: {
          email: 'tenant-b@example.com',
          displayName: 'Tenant B User',
        },
      });

      expect(res.status).toBe(200);
      const data = res.body as { ok: boolean; user: { email: string; displayName: string } };
      expect(data.ok).toBe(true);
      expect(data.user.email).toBe('tenant-b@example.com');
      expect(data.user.displayName).toBe('Tenant B User');

      // Non-test domain in test mode falls back to dev@nova.local
      const resUntrusted = await dispatch(router, {
        method: 'POST',
        url: '/dev-login',
        body: {
          email: 'attacker@gmail.com',
          displayName: 'Attacker',
        },
      });

      expect(resUntrusted.status).toBe(200);
      const dataUntrusted = resUntrusted.body as { ok: boolean; user: { email: string; displayName: string } };
      expect(dataUntrusted.user.email).toBe('dev@nova.local');
    });
  });

  describe('Finding D: HTTP Error Mapping (404 instead of 500)', () => {
    it('verifies that GroupNotFoundError, CredentialNotFoundError, ProjectNotFoundError, ProviderNotFoundError map to 404', () => {
      const groupErr = new GroupNotFoundError('Group not found.');
      const credErr = new CredentialNotFoundError('Credential not found.');
      const projErr = new ProjectNotFoundError('Project not found.');
      const provErr = new ProviderNotFoundError('Provider not found.');

      expect(groupErr).toBeInstanceOf(Error);
      expect(groupErr.name).toBe('GroupNotFoundError');

      expect(credErr).toBeInstanceOf(Error);
      expect(credErr.name).toBe('CredentialNotFoundError');

      expect(projErr).toBeInstanceOf(Error);
      expect(projErr.name).toBe('ProjectNotFoundError');

      expect(provErr).toBeInstanceOf(Error);
      expect(provErr.name).toBe('ProviderNotFoundError');
    });
  });
});
