import { Router } from 'express';
import { z } from 'zod';
import {
  bulkUpdateCredentialsStatusForOwner,
  bulkUpdateGroupsStatusForOwner,
  cloneProjectForOwner,
  createProjectForOwner,
  createProjectKeyForOwner,
  deleteProjectForOwner,
  getGatewayRequestById,
  getProjectForOwner,
  getProjectUsageSummary,
  listAuditLogsForActor,
  listAuditLogsForProject,
  listCredentialsForProject,
  listGatewayRequestsForProject,
  listProjectKeyHashesForOwner,
  listProjectKeysForOwner,
  listProjectsForOwner,
  revokeProjectKeyForOwner,
  rotateProjectKeyForOwner,
  updateProjectForOwner,
  type DatabaseConnection,
} from '@nova/database';
import type { NovaRedisCache } from '@nova/redis';
import { createPlaygroundToken, generateNovaProjectApiKey } from '@nova/security';
import type { ControlPlaneConfig } from '../config.js';
import {
  createRequireCsrfMiddleware,
  HttpError,
  requireUserAuth,
} from '../middleware.js';
import {
  buildProjectConfigExport,
  formatExportAsCsv,
} from '../services/configExportService.js';
import {
  applyProjectConfigImport,
  parseRawImportContent,
  previewProjectConfigImport,
} from '../services/configImportService.js';

const uuidParamSchema = z.string().uuid();

const createProjectBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(500).optional(),
    projectType: z.string().trim().max(50).optional(),
    websiteUrl: z
      .string()
      .trim()
      .url('Website URL must be a valid URL.')
      .max(255)
      .nullable()
      .optional()
      .or(z.literal('')),
    rpmLimit: z.number().int().min(1).max(100_000).optional(),
    monthlyRequestLimit: z.number().int().min(1).max(100_000_000).nullable().optional(),
  })
  .strict();

const updateProjectBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(500).optional(),
    projectType: z.string().trim().max(50).optional(),
    websiteUrl: z
      .string()
      .trim()
      .url('Website URL must be a valid URL.')
      .max(255)
      .nullable()
      .optional()
      .or(z.literal('')),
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

const cloneProjectBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80),
  })
  .strict();

const bulkCredentialsBodySchema = z
  .object({
    credentialIds: z.array(z.string().uuid()).min(1),
    action: z.enum(['enable', 'disable']),
  })
  .strict();

const bulkGroupsBodySchema = z
  .object({
    groupIds: z.array(z.string().uuid()).min(1),
    action: z.enum(['enable', 'disable']),
  })
  .strict();

const importConfigBodySchema = z.object({
  format: z.enum(['json', 'csv']).default('json'),
  content: z.unknown(),
  conflictStrategy: z.enum(['skip', 'overwrite', 'error']).default('skip'),
});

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

  // Phase 3: Gateway Requests Monitoring
  router.get('/projects/:projectId/gateway-requests', async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const statusParam = req.query['status'];
      const status =
        statusParam === 'success' || statusParam === 'error'
          ? (statusParam as 'success' | 'error')
          : undefined;
      const providerSlug =
        typeof req.query['provider'] === 'string' ? req.query['provider'] : undefined;
      const model = typeof req.query['model'] === 'string' ? req.query['model'] : undefined;
      const limit = typeof req.query['limit'] === 'string' ? parseInt(req.query['limit'], 10) : 25;
      const offset =
        typeof req.query['offset'] === 'string' ? parseInt(req.query['offset'], 10) : 0;

      const result = await listGatewayRequestsForProject(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
        {
          status,
          providerSlug,
          model,
          limit,
          offset,
        },
      );

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/projects/:projectId/gateway-requests/:requestId', async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const requestId = req.params['requestId'];
      if (!requestId) {
        throw new HttpError(400, 'INVALID_REQUEST_ID', 'requestId parameter required');
      }

      const request = await getGatewayRequestById(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
        requestId,
      );
      if (!request) {
        throw new HttpError(404, 'REQUEST_NOT_FOUND', 'Gateway request not found.');
      }

      res.json({ request });
    } catch (err) {
      next(err);
    }
  });

  // Phase 3: Usage Summary for Project
  router.get('/projects/:projectId/usage-summary', async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const summary = await getProjectUsageSummary(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
      );
      res.json({ summary });
    } catch (err) {
      next(err);
    }
  });

  // Phase 3: Playground Models Directory for Project
  router.get('/projects/:projectId/playground/models', async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const creds = await listCredentialsForProject(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
      );
      const activeProviderSlugs = new Set(
        creds.filter((c) => c.status === 'active').map((c) => c.providerSlug),
      );

      const catalogModels = [
        { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', providerSlug: 'gemini', recommended: true },
        { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', providerSlug: 'gemini', recommended: false },
        { id: 'gpt-4o-mini', name: 'GPT-4o Mini', providerSlug: 'openai', recommended: true },
        { id: 'gpt-4o', name: 'GPT-4o (Omni)', providerSlug: 'openai', recommended: true },
        {
          id: 'llama-3.3-70b-versatile',
          name: 'Llama 3.3 70B Versatile',
          providerSlug: 'groq',
          recommended: true,
        },
        {
          id: 'llama-3.1-8b-instant',
          name: 'Llama 3.1 8B Instant',
          providerSlug: 'groq',
          recommended: false,
        },
        {
          id: 'mixtral-8x7b-32768',
          name: 'Mixtral 8x7B',
          providerSlug: 'groq',
          recommended: false,
        },
      ];

      const isNonChatModel = (modelId: string): boolean => {
        const lower = modelId.toLowerCase();
        return (
          lower.includes('-tts') ||
          lower.includes('-image') ||
          lower.includes('-live') ||
          lower.includes('native-audio') ||
          lower.includes('embedding') ||
          lower.includes('robotics') ||
          lower.includes('computer-use') ||
          lower.includes('transcribe') ||
          lower.includes('lyria') ||
          lower.includes('genie') ||
          lower.includes('nano-banana') ||
          lower.includes('deep-research') ||
          lower.includes('decision') ||
          lower.includes('antigravity') ||
          lower === 'aqa' ||
          lower.startsWith('gemma-')
        );
      };

      const seenIds = new Set<string>();
      const discoveredEntries: Array<{
        id: string;
        name: string;
        providerSlug: string;
        recommended: boolean;
        hasCredential: boolean;
      }> = [];

      for (const cred of creds) {
        if (cred.status !== 'active') continue;
        const rawDiscovered = Array.isArray(cred.discoveredModels) ? cred.discoveredModels : [];
        for (const item of rawDiscovered) {
          if (!item || typeof item !== 'object') continue;
          const dm = item as {
            modelId?: unknown;
            displayName?: unknown;
            supportsGenerateContent?: unknown;
          };
          if (dm.supportsGenerateContent === false) continue;
          if (
            typeof dm.modelId !== 'string' ||
            !dm.modelId ||
            seenIds.has(dm.modelId) ||
            isNonChatModel(dm.modelId)
          ) {
            continue;
          }
          const displayName =
            typeof dm.displayName === 'string' && dm.displayName ? dm.displayName : dm.modelId;
          seenIds.add(dm.modelId);
          const lowerId = dm.modelId.toLowerCase();
          discoveredEntries.push({
            id: dm.modelId,
            name: displayName,
            providerSlug: cred.providerSlug,
            recommended:
              lowerId === 'gemini-3.5-flash-lite' ||
              lowerId === 'gemini-3.5-flash' ||
              lowerId === 'gemini-flash-latest' ||
              lowerId.includes('gpt-4o') ||
              lowerId.includes('llama-3.3'),
            hasCredential: true,
          });
        }
      }

      const fallbackEntries = catalogModels
        .filter((m) => !seenIds.has(m.id))
        .map((m) => ({
          ...m,
          hasCredential: activeProviderSlugs.has(m.providerSlug),
        }));

      const models = [...fallbackEntries.filter((m) => m.hasCredential), ...discoveredEntries, ...fallbackEntries.filter((m) => !m.hasCredential)];

      res.json({ models });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/projects/:projectId', requireCsrf, async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const outcome = await deleteProjectForOwner(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
      );

      if (!outcome) {
        throw new HttpError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }

      await Promise.all(outcome.revokedKeyHashes.map((h) => deps.cache.invalidateProjectKey(h)));

      res.json({ ok: true, project: outcome.deletedProject });
    } catch (err) {
      next(err);
    }
  });

  router.post('/projects/:projectId/clone', requireCsrf, async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const body = cloneProjectBodySchema.parse(req.body);
      const cloned = await cloneProjectForOwner(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
        { newName: body.name },
      );
      res.status(201).json({ project: cloned });
    } catch (err) {
      next(err);
    }
  });

  router.get('/projects/:projectId/export', async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const format = req.query['format'] === 'csv' ? 'csv' : 'json';
      const exportData = await buildProjectConfigExport(
        deps.dbConn,
        req.authSession!.userId,
        projectId,
      );

      if (!exportData) {
        throw new HttpError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }

      if (format === 'csv') {
        const csv = formatExportAsCsv(exportData);
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="project-${projectId}-config.csv"`);
        res.send(csv);
        return;
      }

      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="project-${projectId}-config.json"`);
      res.json(exportData);
    } catch (err) {
      next(err);
    }
  });

  router.post('/projects/:projectId/import/preview', requireCsrf, async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const body = importConfigBodySchema.parse(req.body);
      const parsedConfig = parseRawImportContent(body.content, body.format);
      const preview = await previewProjectConfigImport(
        deps.dbConn,
        req.authSession!.userId,
        projectId,
        parsedConfig,
        body.conflictStrategy,
      );
      res.json({ preview });
    } catch (err) {
      next(err);
    }
  });

  router.post('/projects/:projectId/import/apply', requireCsrf, async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const body = importConfigBodySchema.parse(req.body);
      const parsedConfig = parseRawImportContent(body.content, body.format);
      const result = await applyProjectConfigImport(
        deps.dbConn,
        req.authSession!.userId,
        projectId,
        parsedConfig,
        body.conflictStrategy,
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/projects/:projectId/audit-logs', async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const limit = typeof req.query['limit'] === 'string' ? parseInt(req.query['limit'], 10) : 50;
      const offset = typeof req.query['offset'] === 'string' ? parseInt(req.query['offset'], 10) : 0;
      const logs = await listAuditLogsForProject(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
        limit,
        offset,
      );
      res.json({ logs });
    } catch (err) {
      next(err);
    }
  });

  router.post('/projects/:projectId/credentials/bulk', requireCsrf, async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const body = bulkCredentialsBodySchema.parse(req.body);
      const outcome = await bulkUpdateCredentialsStatusForOwner(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
        body.credentialIds,
        body.action === 'enable' ? 'active' : 'disabled',
      );
      res.json({ ok: true, result: outcome });
    } catch (err) {
      next(err);
    }
  });

  router.post('/projects/:projectId/groups/bulk', requireCsrf, async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const body = bulkGroupsBodySchema.parse(req.body);
      const outcome = await bulkUpdateGroupsStatusForOwner(
        deps.dbConn.db,
        req.authSession!.userId,
        projectId,
        body.groupIds,
        body.action === 'enable',
      );
      res.json({ ok: true, result: outcome });
    } catch (err) {
      next(err);
    }
  });

  router.post('/projects/:projectId/playground-token', async (req, res, next) => {
    try {
      const projectId = parseUuidOrBadRequest(req.params['projectId'], 'projectId');
      const project = await getProjectForOwner(deps.dbConn.db, req.authSession!.userId, projectId);
      if (!project) {
        throw new HttpError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }
      const rawKeyId = req.body && typeof req.body === 'object' && 'keyId' in req.body ? req.body.keyId : undefined;
      const keyId = rawKeyId && typeof rawKeyId === 'string' && rawKeyId.trim()
        ? parseUuidOrBadRequest(rawKeyId, 'keyId')
        : undefined;

      const token = createPlaygroundToken(
        {
          projectId,
          keyId,
          expiresInMs: 24 * 60 * 60 * 1000,
        },
        deps.config.apiKeyPepper,
      );

      res.json({
        token,
        projectId,
        keyId: keyId ?? null,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
