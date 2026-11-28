import { Router } from 'express';
import {
  AccountEmailConflictError,
  listUserSessions,
  revokeSessionForUser,
  upsertGoogleUserAndCreateSession,
  UserSuspendedError,
  type DatabaseConnection,
} from '@nova/database';
import type { Logger } from '@nova/observability';
import type { NovaRedisCache } from '@nova/redis';
import {
  generateOAuthToken,
  generatePkcePair,
  hashCsrfToken,
  hashIpPrefix,
  hashSessionToken,
  hashUserAgent,
  hmacSha256Hex,
  sealOAuthTxCookie,
  unsealOAuthTxCookie,
  validateSafeReturnTo,
} from '@nova/security';
import { z } from 'zod';
import type { ControlPlaneConfig } from '../config.js';
import {
  createRequireCsrfMiddleware,
  HttpError,
  OAUTH_TX_COOKIE_NAME,
  requireUserAuth,
  SESSION_COOKIE_NAME,
} from '../middleware.js';
import { OAuthExchangeError, type GoogleOidcProvider } from '../oidcClient.js';

const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const uuidSchema = z.string().uuid();

export function createAuthRoutes(deps: {
  config: ControlPlaneConfig;
  dbConn: DatabaseConnection;
  cache: NovaRedisCache;
  oidcProvider: GoogleOidcProvider;
  logger: Logger;
}): Router {
  const router = Router();
  const requireCsrf = createRequireCsrfMiddleware(deps.config.sessionSecret);

  router.get('/me', (req, res) => {
    if (!req.authSession) {
      res.json({
        authenticated: false,
        user: null,
        csrfToken: null,
      });
      return;
    }

    const rawSid = req.cookies?.[SESSION_COOKIE_NAME];
    const csrfToken =
      typeof rawSid === 'string'
        ? hmacSha256Hex(deps.config.sessionSecret, `csrf_for_sid:${rawSid}`)
        : null;

    res.json({
      authenticated: true,
      user: {
        id: req.authSession.userId,
        email: req.authSession.email,
        displayName: req.authSession.displayName,
        avatarUrl: req.authSession.avatarUrl,
      },
      csrfToken,
    });
  });

  router.post('/dev-login', async (req, res, next) => {
    try {
      // Security Invariant: Development login is strictly forbidden in production.
      // Cannot be bypassed by environment flags. Always returns 404 in production.
      if (deps.config.nodeEnv === 'production') {
        throw new HttpError(404, 'NOT_FOUND', 'Endpoint not found.');
      }

      // Security Invariant: Fixed, non-spoofable developer identity in development.
      // In test mode only, allow reserved test domains to support multi-tenant integration test fixtures.
      let email = 'dev@nova.local';
      let displayName = 'Local Developer';

      if (deps.config.nodeEnv === 'test' && typeof req.body?.email === 'string') {
        const candidate = req.body.email.trim().toLowerCase();
        if (
          candidate.endsWith('@example.com') ||
          candidate.endsWith('@test.local') ||
          candidate.endsWith('@nova.local')
        ) {
          email = candidate;
          if (typeof req.body?.displayName === 'string' && req.body.displayName.trim().length > 0) {
            displayName = req.body.displayName.trim();
          }
        }
      }

      // Security Invariant: Uses dedicated 'local-dev-' subject prefix.
      // Real Google OAuth subjects are strictly numeric digits, so they can NEVER
      // collide with local-dev subjects in the oauth_accounts table.
      const provider = 'google';
      const providerSubject = `local-dev-${email}`;

      const sessionToken = generateOAuthToken(32);
      const sessionTokenHash = hashSessionToken(sessionToken, deps.config.sessionSecret);
      const csrfToken = hmacSha256Hex(deps.config.sessionSecret, `csrf_for_sid:${sessionToken}`);
      const csrfSecretHash = hashCsrfToken(csrfToken, deps.config.sessionSecret);
      const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_MS);

      const result = await upsertGoogleUserAndCreateSession(deps.dbConn.db, {
        provider,
        providerSubject,
        email,
        displayName,
        avatarUrl: null,
        sessionTokenHash,
        csrfSecretHash,
        userAgentHash: hashUserAgent(req.header('user-agent')),
        ipPrefix: hashIpPrefix(req.ip),
        expiresAt,
      });

      await deps.cache.setSession(sessionTokenHash, {
        sessionId: result.sessionId,
        userId: result.userId,
        email: result.email,
        displayName: result.displayName,
        avatarUrl: result.avatarUrl,
        csrfSecretHash,
        expiresAtIso: expiresAt.toISOString(),
        userStatus: result.userStatus,
      });

      res.cookie(SESSION_COOKIE_NAME, sessionToken, {
        httpOnly: true,
        secure: deps.config.cookieSecure,
        sameSite: 'lax',
        path: '/',
        maxAge: SESSION_MAX_AGE_MS,
      });

      res.json({
        ok: true,
        user: {
          id: result.userId,
          email: result.email,
          displayName: result.displayName,
        },
        csrfToken,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/google/start', (req, res) => {
    const returnTo = validateSafeReturnTo(req.query['returnTo'], '/projects');
    const state = generateOAuthToken(24);
    const nonce = generateOAuthToken(24);
    const { codeVerifier, codeChallenge } = generatePkcePair();

    const sealedTx = sealOAuthTxCookie(
      {
        state,
        nonce,
        codeVerifier,
        returnTo,
        createdAt: Date.now(),
      },
      deps.config.oauthTxSecret,
    );

    res.cookie(OAUTH_TX_COOKIE_NAME, sealedTx, {
      httpOnly: true,
      secure: deps.config.cookieSecure,
      sameSite: 'lax',
      path: '/api/cp/auth/google',
      maxAge: 10 * 60 * 1000,
    });

    const authUrl = deps.oidcProvider.buildAuthUrl({ state, nonce, codeChallenge });
    res.redirect(302, authUrl);
  });

  router.get('/google/callback', async (req, res, next) => {
    try {
      const errorParam = req.query['error'];
      if (typeof errorParam === 'string' && errorParam.length > 0) {
        res.clearCookie(OAUTH_TX_COOKIE_NAME, { path: '/api/cp/auth/google' });
        const loginUrl = new URL('/login', deps.config.appOrigin);
        loginUrl.searchParams.set('error', 'oauth_denied');
        res.redirect(302, loginUrl.toString());
        return;
      }

      const code = req.query['code'];
      const state = req.query['state'];
      const rawTxCookie = req.cookies?.[OAUTH_TX_COOKIE_NAME];

      if (typeof code !== 'string' || typeof state !== 'string' || typeof rawTxCookie !== 'string') {
        throw new HttpError(400, 'OAUTH_INVALID_REQUEST', 'Missing OAuth callback state or code.');
      }

      let tx;
      try {
        tx = unsealOAuthTxCookie(rawTxCookie, deps.config.oauthTxSecret);
      } catch {
        throw new HttpError(400, 'OAUTH_TX_INVALID', 'Invalid or expired OAuth transaction.');
      }

      if (tx.state !== state) {
        throw new HttpError(400, 'OAUTH_STATE_MISMATCH', 'OAuth state validation failed.');
      }

      const identity = await deps.oidcProvider.exchangeAndVerifyIdToken({
        code,
        codeVerifier: tx.codeVerifier,
        expectedNonce: tx.nonce,
      });

      const sessionToken = generateOAuthToken(32);
      const sessionTokenHash = hashSessionToken(sessionToken, deps.config.sessionSecret);
      const csrfToken = hmacSha256Hex(deps.config.sessionSecret, `csrf_for_sid:${sessionToken}`);
      const csrfSecretHash = hashCsrfToken(csrfToken, deps.config.sessionSecret);
      const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_MS);

      const result = await upsertGoogleUserAndCreateSession(deps.dbConn.db, {
        providerSubject: identity.sub,
        email: identity.email,
        displayName: identity.displayName,
        avatarUrl: identity.avatarUrl,
        sessionTokenHash,
        csrfSecretHash,
        userAgentHash: hashUserAgent(req.header('user-agent')),
        ipPrefix: hashIpPrefix(req.ip),
        expiresAt,
      });

      await deps.cache.setSession(sessionTokenHash, {
        sessionId: result.sessionId,
        userId: result.userId,
        email: result.email,
        displayName: result.displayName,
        avatarUrl: result.avatarUrl,
        csrfSecretHash,
        expiresAtIso: expiresAt.toISOString(),
        userStatus: result.userStatus,
      });

      res.clearCookie(OAUTH_TX_COOKIE_NAME, { path: '/api/cp/auth/google' });
      res.cookie(SESSION_COOKIE_NAME, sessionToken, {
        httpOnly: true,
        secure: deps.config.cookieSecure,
        sameSite: 'lax',
        path: '/',
        maxAge: SESSION_MAX_AGE_MS,
      });

      const targetUrl = new URL(validateSafeReturnTo(tx.returnTo), deps.config.appOrigin);
      res.redirect(302, targetUrl.toString());
    } catch (err) {
      res.clearCookie(OAUTH_TX_COOKIE_NAME, { path: '/api/cp/auth/google' });
      deps.logger.warn(
        { err: err instanceof Error ? err.message : 'OAuth error' },
        'Google OAuth callback failed',
      );
      if (err instanceof AccountEmailConflictError) {
        next(new HttpError(409, 'ACCOUNT_EMAIL_CONFLICT', err.message));
        return;
      }
      if (err instanceof UserSuspendedError) {
        next(new HttpError(403, 'USER_SUSPENDED', err.message));
        return;
      }
      if (err instanceof OAuthExchangeError) {
        next(
          new HttpError(
            err.isTimeout ? 504 : 502,
            err.isTimeout ? 'OAUTH_TIMEOUT' : 'OAUTH_EXCHANGE_FAILED',
            err.message,
          ),
        );
        return;
      }
      next(err);
    }
  });

  router.post('/logout', requireUserAuth, requireCsrf, async (req, res, next) => {
    try {
      const auth = req.authSession!;
      const revoked = await revokeSessionForUser(deps.dbConn.db, auth.userId, auth.sessionId);
      if (revoked.sessionTokenHash) {
        await deps.cache.invalidateSession(revoked.sessionTokenHash);
      } else {
        await deps.cache.invalidateSession(auth.sessionTokenHash);
      }

      res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/sessions', requireUserAuth, async (req, res, next) => {
    try {
      const list = await listUserSessions(deps.dbConn.db, req.authSession!.userId);
      res.json({
        sessions: list.map((item) => ({
          ...item,
          isCurrent: item.id === req.authSession!.sessionId,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/sessions/:sessionId', requireUserAuth, requireCsrf, async (req, res, next) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params['sessionId']);
      if (!parsedId.success) {
        throw new HttpError(400, 'INVALID_ID', 'Invalid sessionId parameter.');
      }
      const sessionId = parsedId.data;
      const result = await revokeSessionForUser(
        deps.dbConn.db,
        req.authSession!.userId,
        sessionId,
      );
      if (!result.revoked) {
        throw new HttpError(404, 'SESSION_NOT_FOUND', 'Session not found.');
      }
      if (result.sessionTokenHash) {
        await deps.cache.invalidateSession(result.sessionTokenHash);
      }
      if (sessionId === req.authSession!.sessionId) {
        res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
