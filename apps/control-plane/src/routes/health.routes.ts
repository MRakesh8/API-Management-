import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  getCredentialHealth,
  getCredentialHealthHistory,
  getProjectHealthSummary,
  HealthCredentialNotFoundError,
  type DatabaseConnection,
} from '@nova/database';
import type { Logger } from '@nova/observability';
import type { NovaRedisCache } from '@nova/redis';
import type { ControlPlaneConfig } from '../config.js';
import {
  createRequireCsrfMiddleware,
  HttpError,
  requireUserAuth,
} from '../middleware.js';
import {
  ConcurrentHealthCheckError,
  CredentialDisabledError,
  executeCredentialHealthCheck,
  HealthCheckUnsupportedError,
} from '../services/healthMonitor.service.js';

const uuidParamSchema = z.string().uuid();
const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export function createHealthRoutes(deps: {
  config: ControlPlaneConfig;
  dbConn: DatabaseConnection;
  cache: NovaRedisCache;
  logger: Logger;
  disableRateLimit?: boolean;
  fetchImpl?: typeof fetch;
  lookupFn?: (hostname: string, options: { all: boolean }) => Promise<Array<{ address: string; family: number }>>;
}): Router {
  const router = Router();
  const requireCsrf = createRequireCsrfMiddleware(deps.config.sessionSecret);

  // Per-credential health check rate limiter to prevent upstream abuse
  const healthCheckRateLimiter = deps.disableRateLimit
    ? (((_req, _res, next) => next()) as import('express').RequestHandler)
    : rateLimit({
        windowMs: 60 * 1000,
        limit: 10,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        keyGenerator: (req) =>
          `${req.authSession?.userId ?? req.ip}:${req.params.credentialId}`,
        handler: (_req, res) => {
          res.status(429).json({
            error: {
              code: 'RATE_LIMITED',
              message:
                'Too many health check requests for this credential. Maximum 10 per minute.',
            },
          });
        },
      });

  // 1. Project Health Summary
  router.get(
    '/projects/:projectId/health/summary',
    requireUserAuth,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const actorUserId = req.authSession!.userId;

        const summary = await getProjectHealthSummary(
          deps.dbConn.db,
          actorUserId,
          projectId,
        );

        res.json({ summary });
      } catch (err) {
        next(err);
      }
    },
  );

  // 2. Specific Credential Health Status
  router.get(
    '/projects/:projectId/credentials/:credentialId/health',
    requireUserAuth,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const credentialId = uuidParamSchema.parse(req.params.credentialId);
        const actorUserId = req.authSession!.userId;

        const health = await getCredentialHealth(
          deps.dbConn.db,
          actorUserId,
          projectId,
          credentialId,
        );

        if (!health) {
          throw new HttpError(404, 'NOT_FOUND', 'Credential not found.');
        }

        res.json({ health });
      } catch (err) {
        next(err);
      }
    },
  );

  // 3. Credential Health Check History
  router.get(
    '/projects/:projectId/credentials/:credentialId/health/history',
    requireUserAuth,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const credentialId = uuidParamSchema.parse(req.params.credentialId);
        const actorUserId = req.authSession!.userId;
        const query = historyQuerySchema.parse(req.query);

        const history = await getCredentialHealthHistory(
          deps.dbConn.db,
          actorUserId,
          projectId,
          credentialId,
          query.limit,
        );

        res.json({ history });
      } catch (err) {
        next(err);
      }
    },
  );

  // 4. Trigger Manual Health Check (Check-Now)
  router.post(
    '/projects/:projectId/credentials/:credentialId/health/check',
    requireUserAuth,
    requireCsrf,
    healthCheckRateLimiter,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const credentialId = uuidParamSchema.parse(req.params.credentialId);
        const actorUserId = req.authSession!.userId;

        const { result, credential } = await executeCredentialHealthCheck(
          {
            dbConn: deps.dbConn,
            cache: deps.cache,
            kekKeyring: deps.config.kekKeyring,
            logger: deps.logger,
            probeTimeoutMs: deps.config.healthProbeTimeoutMs,
            fetchImpl: deps.fetchImpl,
            lookupFn: deps.lookupFn,
          },
          actorUserId,
          projectId,
          credentialId,
          'manual',
        );

        res.json({ result, credential });
      } catch (err) {
        if (err instanceof ConcurrentHealthCheckError) {
          res.status(409).json({
            error: {
              code: 'HEALTH_CHECK_IN_PROGRESS',
              message: err.message,
            },
          });
          return;
        }
        if (err instanceof HealthCredentialNotFoundError) {
          next(new HttpError(404, 'NOT_FOUND', 'Credential not found.'));
          return;
        }
        if (err instanceof CredentialDisabledError) {
          next(new HttpError(400, 'CREDENTIAL_DISABLED', err.message));
          return;
        }
        if (err instanceof HealthCheckUnsupportedError) {
          next(new HttpError(400, 'HEALTH_CHECK_UNSUPPORTED', err.message));
          return;
        }
        next(err);
      }
    },
  );

  return router;
}
