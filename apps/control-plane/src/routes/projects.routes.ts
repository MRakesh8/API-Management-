import { Router } from 'express';
import { z } from 'zod';
import {
  createProjectForOwner,
  createProjectKeyForOwner,
  getProjectForOwner,
  listAuditLogsForActor,
  listProjectKeyHashesForOwner,
  listProjectKeysForOwner,
  listProjectsForOwner,
  revokeProjectKeyForOwner,
  rotateProjectKeyForOwner,
  updateProjectForOwner,
  type DatabaseConnection,
} from '@nova/database';
import type { NovaRedisCache } from '@nova/redis';
import { generateNovaProjectApiKey } from '@nova/security';
import type { ControlPlaneConfig } from '../config.js';
import {
  createRequireCsrfMiddleware,
  HttpError,
  requireUserAuth,
} from '../middleware.js';

const uuidParamSchema = z.string().uuid();

const createProjectBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(500).optional(),
    rpmLimit: z.number().int().min(1).max(100_000).optional(),
    monthlyRequestLimit: z.number().int().min(1).max(100_000_000).nullable().optional(),
  })
  .strict();

const updateProjectBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(500).optional(),
    status: z.enum(['active', 'archived']).optional(),
    rpmLimit: z.number().int().min(1).max(100_000).optional(),
    monthlyRequestLimit: z.number().int().min(1).max(100_000_000).nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one updatable field must be provided.',
  });

const createKeyBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    environment: z.enum(['live', 'test']).default('live'),
    rpmOverride: z.number().int().min(1).max(100_000).nullable().optional(),
    expiresAt: z
      .string()
      .datetime()
      .refine((value) => Date.parse(value) > Date.now(), {
        message: 'Key expiration timestamp must be in the future.',
      })
      .nullable()
      .optional(),
  })
  .strict();

function parseUuidOrBadRequest(value: unknown, label: string): string {
  const parsed = uuidParamSchema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, 'INVALID_ID', `Invalid ${label} parameter.`);
  }
  return parsed.data;
}

export function createProjectRoutes(deps: {
  config: ControlPlaneConfig;
  dbConn: DatabaseConnection;
  cache: NovaRedisCache;
}): Router {
  const router = Router();
  const requireCsrf = createRequireCsrfMiddleware(deps.config.sessionSecret);

  router.use(requireUserAuth);

  router.get('/projects', async (req, res, next) => {
    try {
      const items = await listProjectsForOwner(deps.dbConn.db, req.authSession!.userId);
      res.json({ projects: items });
    } catch (err) {
      next(err);
    }
  });

  router.post('/projects', requireCsrf, async (req, res, next) => {
    try {
      const body = createProjectBodySchema.parse(req.body);
      const project = await createProjectForOwner(deps.dbConn.db, req.authSession!.userId, body);
      res.status(201).json({ project });
    } catch (err) {
      next(err);
    }
  });

  router.get('/projects/:projectId', async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const project = await getProjectForOwner(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
      );
      if (!project) {
        throw new HttpError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }
      res.json({ project });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/projects/:projectId', requireCsrf, async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const body = updateProjectBodySchema.parse(req.body);
      const updated = await updateProjectForOwner(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
        body,
      );
      if (!updated) {
        throw new HttpError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }
      if (body.status !== undefined || body.rpmLimit !== undefined) {
        const keyHashes = await listProjectKeyHashesForOwner(
          deps.dbConn.db,
          req.authSession!.userId,
          projectId,
        );
        await Promise.all(keyHashes.map((h) => deps.cache.invalidateProjectKey(h)));
      }
      res.json({ project: updated });
    } catch (err) {
      next(err);
    }
  });

  router.get('/projects/:projectId/keys', async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const keys = await listProjectKeysForOwner(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
      );
      if (keys === null) {
        throw new HttpError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }
      res.json({ keys });
    } catch (err) {
      next(err);
    }
  });

  router.post('/projects/:projectId/keys', requireCsrf, async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const body = createKeyBodySchema.parse(req.body);
      const generated = generateNovaProjectApiKey(deps.config.apiKeyPepper, body.environment);

      const outcome = await createProjectKeyForOwner(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
        {
          name: body.name,
          keyPrefix: generated.keyPrefix,
          keyLast4: generated.keyLast4,
          keyHash: generated.keyHash,
          rpmOverride: body.rpmOverride ?? null,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        },
      );

      if (!outcome.ok) {
        if (outcome.reason === 'archived') {
          throw new HttpError(409, 'PROJECT_ARCHIVED', 'Cannot issue keys for an archived project.');
        }
        throw new HttpError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }

      // Plaintext key is returned ONCE upon creation and never retrievable again
      res.status(201).json({
        key: outcome.key,
        plaintextKey: generated.plaintext,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/projects/:projectId/keys/:keyId/rotate', requireCsrf, async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const keyId = parseUuidOrBadRequest(req.params['keyId'], 'keyId');
      const generated = generateNovaProjectApiKey(deps.config.apiKeyPepper, 'live');

      const outcome = await rotateProjectKeyForOwner(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
        keyId,
        {
          keyPrefix: generated.keyPrefix,
          keyLast4: generated.keyLast4,
          keyHash: generated.keyHash,
        },
      );

      if (!outcome.ok) {
        if (outcome.reason === 'archived') {
          throw new HttpError(409, 'PROJECT_ARCHIVED', 'Cannot rotate keys on an archived project.');
        }
        if (outcome.reason === 'already_revoked') {
          throw new HttpError(409, 'KEY_ALREADY_REVOKED', 'Cannot rotate a revoked key.');
        }
        throw new HttpError(404, 'KEY_NOT_FOUND', 'API key not found.');
      }

      await deps.cache.invalidateProjectKey(outcome.oldKeyHash);

      res.status(201).json({
        key: outcome.newKey,
        plaintextKey: generated.plaintext,
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/projects/:projectId/keys/:keyId', requireCsrf, async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const keyId = parseUuidOrBadRequest(req.params['keyId'], 'keyId');

      const result = await revokeProjectKeyForOwner(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
        keyId,
      );

      if (!result.revoked) {
        throw new HttpError(404, 'KEY_NOT_FOUND', 'Active API key not found.');
      }
      if (result.keyHash) {
        await deps.cache.invalidateProjectKey(result.keyHash);
      }

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/audit-logs', async (req, res, next) => {
    try {
      const logs = await listAuditLogsForActor(deps.dbConn.db, req.authSession!.userId);
      res.json({ logs });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
