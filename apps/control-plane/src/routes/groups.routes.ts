import { Router } from 'express';
import { z } from 'zod';
import {
  assignCredentialToGroup,
  createGroup,
  CredentialNotFoundError,
  deleteGroup,
  DuplicateGroupAssignmentError,
  DuplicateGroupNameError,
  getGroupById,
  GroupNotFoundError,
  listGroupsForProject,
  ProjectNotFoundError,
  unassignCredentialFromGroup,
  updateGroup,
  updateGroupCredentialAssignment,
  type DatabaseConnection,
} from '@nova/database';
import type { NovaRedisCache } from '@nova/redis';
import type { ControlPlaneConfig } from '../config.js';
import {
  createRequireCsrfMiddleware,
  HttpError,
  requireUserAuth,
} from '../middleware.js';

const uuidParamSchema = z.string().uuid();

const createGroupBodySchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(500).optional(),
    isEnabled: z.boolean().default(true),
    priorityTier: z.number().int().min(1).max(100).default(1),
    weight: z.number().int().min(1).max(1000).default(100),
    routingMode: z.enum(['hybrid']).default('hybrid'),
    routingStrategy: z
      .enum(['health_priority', 'weighted', 'latency_optimized'])
      .default('health_priority'),
    failoverEnabled: z.boolean().default(true),
    maxFailoverAttempts: z.number().int().min(1).max(5).default(3),
    circuitBreakerEnabled: z.boolean().default(true),
  })
  .strict();

const updateGroupBodySchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(500).optional(),
    isEnabled: z.boolean().optional(),
    priorityTier: z.number().int().min(1).max(100).optional(),
    weight: z.number().int().min(1).max(1000).optional(),
    routingStrategy: z.enum(['health_priority', 'weighted', 'latency_optimized']).optional(),
    failoverEnabled: z.boolean().optional(),
    maxFailoverAttempts: z.number().int().min(1).max(5).optional(),
    circuitBreakerEnabled: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field to update must be provided.',
  });

const assignCredentialBodySchema = z
  .object({
    credentialId: z.string().uuid(),
    isEnabled: z.boolean().default(true),
    weight: z.number().int().min(1).max(1000).default(100),
  })
  .strict();

const updateAssignmentBodySchema = z
  .object({
    isEnabled: z.boolean().optional(),
    weight: z.number().int().min(1).max(1000).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field to update must be provided.',
  });

export function createGroupRoutes(deps: {
  config: ControlPlaneConfig;
  dbConn: DatabaseConnection;
  cache: NovaRedisCache;
}): Router {
  const router = Router();
  const requireCsrf = createRequireCsrfMiddleware(deps.config.sessionSecret);

  // List all groups for project
  router.get('/projects/:projectId/groups', requireUserAuth, async (req, res, next) => {
    try {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const actorUserId = req.authSession!.userId;
      const groups = await listGroupsForProject(deps.dbConn.db, actorUserId, projectId);
      res.json({ groups });
    } catch (err) {
      next(err);
    }
  });

  // Get a single group by ID
  router.get('/projects/:projectId/groups/:groupId', requireUserAuth, async (req, res, next) => {
    try {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const groupId = uuidParamSchema.parse(req.params.groupId);
      const actorUserId = req.authSession!.userId;

      const group = await getGroupById(deps.dbConn.db, actorUserId, projectId, groupId);
      if (!group) {
        throw new HttpError(404, 'NOT_FOUND', 'API group not found.');
      }
      res.json({ group });
    } catch (err) {
      next(err);
    }
  });

  // Create a new group
  router.post(
    '/projects/:projectId/groups',
    requireUserAuth,
    requireCsrf,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const actorUserId = req.authSession!.userId;
        const body = createGroupBodySchema.parse(req.body);

        const group = await createGroup(deps.dbConn.db, actorUserId, projectId, body);
        res.status(201).json({ group });
      } catch (err) {
        if (err instanceof DuplicateGroupNameError) {
          next(new HttpError(409, 'DUPLICATE_GROUP_NAME', err.message));
          return;
        }
        if (err instanceof ProjectNotFoundError) {
          next(new HttpError(404, 'NOT_FOUND', 'Project not found.'));
          return;
        }
        next(err);
      }
    },
  );

  // Update a group
  router.patch(
    '/projects/:projectId/groups/:groupId',
    requireUserAuth,
    requireCsrf,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const groupId = uuidParamSchema.parse(req.params.groupId);
        const actorUserId = req.authSession!.userId;
        const body = updateGroupBodySchema.parse(req.body);

        const group = await updateGroup(deps.dbConn.db, actorUserId, projectId, groupId, body);
        if (!group) {
          throw new HttpError(404, 'NOT_FOUND', 'API group not found.');
        }
        res.json({ group });
      } catch (err) {
        if (err instanceof DuplicateGroupNameError) {
          next(new HttpError(409, 'DUPLICATE_GROUP_NAME', err.message));
          return;
        }
        next(err);
      }
    },
  );

  // Delete a group
  router.delete(
    '/projects/:projectId/groups/:groupId',
    requireUserAuth,
    requireCsrf,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const groupId = uuidParamSchema.parse(req.params.groupId);
        const actorUserId = req.authSession!.userId;

        const deleted = await deleteGroup(deps.dbConn.db, actorUserId, projectId, groupId);
        if (!deleted) {
          throw new HttpError(404, 'NOT_FOUND', 'API group not found.');
        }
        res.json({ success: true, groupId });
      } catch (err) {
        next(err);
      }
    },
  );

  // Assign credential to group
  router.post(
    '/projects/:projectId/groups/:groupId/credentials',
    requireUserAuth,
    requireCsrf,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const groupId = uuidParamSchema.parse(req.params.groupId);
        const actorUserId = req.authSession!.userId;
        const body = assignCredentialBodySchema.parse(req.body);

        const assignment = await assignCredentialToGroup(
          deps.dbConn.db,
          actorUserId,
          projectId,
          groupId,
          body,
        );
        res.status(201).json({ assignment });
      } catch (err) {
        if (err instanceof DuplicateGroupAssignmentError) {
          next(new HttpError(409, 'DUPLICATE_GROUP_ASSIGNMENT', err.message));
          return;
        }
        if (err instanceof GroupNotFoundError) {
          next(new HttpError(404, 'NOT_FOUND', err.message));
          return;
        }
        if (err instanceof CredentialNotFoundError) {
          next(new HttpError(404, 'NOT_FOUND', err.message));
          return;
        }
        next(err);
      }
    },
  );

  // Update assignment weight / isEnabled
  router.patch(
    '/projects/:projectId/groups/:groupId/credentials/:credentialId',
    requireUserAuth,
    requireCsrf,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const groupId = uuidParamSchema.parse(req.params.groupId);
        const credentialId = uuidParamSchema.parse(req.params.credentialId);
        const actorUserId = req.authSession!.userId;
        const body = updateAssignmentBodySchema.parse(req.body);

        const assignment = await updateGroupCredentialAssignment(
          deps.dbConn.db,
          actorUserId,
          projectId,
          groupId,
          credentialId,
          body,
        );
        if (!assignment) {
          throw new HttpError(404, 'NOT_FOUND', 'Group credential assignment not found.');
        }
        res.json({ assignment });
      } catch (err) {
        next(err);
      }
    },
  );

  // Unassign credential from group
  router.delete(
    '/projects/:projectId/groups/:groupId/credentials/:credentialId',
    requireUserAuth,
    requireCsrf,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const groupId = uuidParamSchema.parse(req.params.groupId);
        const credentialId = uuidParamSchema.parse(req.params.credentialId);
        const actorUserId = req.authSession!.userId;

        const deleted = await unassignCredentialFromGroup(
          deps.dbConn.db,
          actorUserId,
          projectId,
          groupId,
          credentialId,
        );
        if (!deleted) {
          throw new HttpError(404, 'NOT_FOUND', 'Group credential assignment not found.');
        }
        res.json({ success: true, credentialId });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
