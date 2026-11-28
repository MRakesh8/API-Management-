import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  getAnalyticsOverview,
  getAnalyticsTrends,
  getApiGroupAnalytics,
  getExportAnalyticsData,
  getModelAnalytics,
  getProviderAnalytics,
  getProjectForOwner,
  type DatabaseConnection,
} from '@nova/database';
import type { ControlPlaneConfig } from '../config.js';
import { HttpError, requireUserAuth } from '../middleware.js';
import {
  generateAnalyticsCsv,
  parseAnalyticsFilter,
} from '../services/analyticsService.js';

export function createAnalyticsRoutes(deps: {
  config: ControlPlaneConfig;
  dbConn: DatabaseConnection;
}): Router {
  const router = Router();

  // Helper to validate project ownership if a specific projectId is requested
  async function validateProjectIfSpecified(
    actorUserId: string,
    projectId?: string,
  ): Promise<void> {
    if (projectId && projectId !== 'all') {
      const proj = await getProjectForOwner(deps.dbConn.db, actorUserId, projectId);
      if (!proj) {
        throw new HttpError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }
    }
  }

  // 1. Overview KPIs
  router.get(
    '/analytics/overview',
    requireUserAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorUserId = req.authSession!.userId;
        const filter = parseAnalyticsFilter(req.query as Record<string, unknown>);
        await validateProjectIfSpecified(actorUserId, filter.projectId);

        const overview = await getAnalyticsOverview(deps.dbConn.db, actorUserId, filter);
        res.json({ overview });
      } catch (err) {
        next(err);
      }
    },
  );

  // 2. Request & Token Trends (Time-series)
  router.get(
    '/analytics/trends',
    requireUserAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorUserId = req.authSession!.userId;
        const filter = parseAnalyticsFilter(req.query as Record<string, unknown>);
        await validateProjectIfSpecified(actorUserId, filter.projectId);

        const trends = await getAnalyticsTrends(deps.dbConn.db, actorUserId, filter);
        res.json({ trends });
      } catch (err) {
        next(err);
      }
    },
  );

  // 3. Provider Analytics
  router.get(
    '/analytics/providers',
    requireUserAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorUserId = req.authSession!.userId;
        const filter = parseAnalyticsFilter(req.query as Record<string, unknown>);
        await validateProjectIfSpecified(actorUserId, filter.projectId);

        const providers = await getProviderAnalytics(deps.dbConn.db, actorUserId, filter);
        res.json({ providers });
      } catch (err) {
        next(err);
      }
    },
  );

  // 4. Model Analytics
  router.get(
    '/analytics/models',
    requireUserAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorUserId = req.authSession!.userId;
        const filter = parseAnalyticsFilter(req.query as Record<string, unknown>);
        await validateProjectIfSpecified(actorUserId, filter.projectId);

        const models = await getModelAnalytics(deps.dbConn.db, actorUserId, filter);
        res.json({ models });
      } catch (err) {
        next(err);
      }
    },
  );

  // 5. API Group Analytics (with failover attempt counts)
  router.get(
    '/analytics/groups',
    requireUserAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorUserId = req.authSession!.userId;
        const filter = parseAnalyticsFilter(req.query as Record<string, unknown>);
        await validateProjectIfSpecified(actorUserId, filter.projectId);

        const groups = await getApiGroupAnalytics(deps.dbConn.db, actorUserId, filter);
        res.json({ groups });
      } catch (err) {
        next(err);
      }
    },
  );

  // 6. CSV Export
  router.get(
    '/analytics/export',
    requireUserAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorUserId = req.authSession!.userId;
        const filter = parseAnalyticsFilter(req.query as Record<string, unknown>);
        await validateProjectIfSpecified(actorUserId, filter.projectId);

        const rows = await getExportAnalyticsData(deps.dbConn.db, actorUserId, filter, 5000);
        const csvContent = generateAnalyticsCsv(rows);

        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const filename = `nova-analytics-${timestamp}.csv`;

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).send(csvContent);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
