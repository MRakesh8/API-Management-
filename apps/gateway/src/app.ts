import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { DatabaseConnection } from '@nova/database';
import type { Logger } from '@nova/observability';
import { checkRedisHealth, NovaRedisCache, type RedisStoreClient } from '@nova/redis';
import type { GatewayConfig } from './config.js';
import { createNovaKeyAuthMiddleware } from './novaKeyAuth.js';

export interface GatewayDeps {
  config: GatewayConfig;
  dbConn: DatabaseConnection;
  redis: RedisStoreClient;
  logger: Logger;
}

export function createGatewayApp(deps: GatewayDeps): Express {
  const app = express();
  const cache = new NovaRedisCache(deps.redis);
  const novaKeyAuth = createNovaKeyAuthMiddleware({
    dbConn: deps.dbConn,
    cache,
    apiKeyPepper: deps.config.apiKeyPepper,
    logger: deps.logger,
  });

  app.use(helmet());
  app.use(express.json({ limit: '2mb' }));

  app.get('/v1/health', async (_req, res) => {
    const [dbOk, redisStatus] = await Promise.all([
      deps.dbConn.ping(),
      checkRedisHealth(deps.redis),
    ]);
    const ok = dbOk && redisStatus === 'up';
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      service: 'gateway',
      db: dbOk ? 'up' : 'down',
      redis: redisStatus,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/v1/auth-check', novaKeyAuth, (req, res) => {
    res.json({
      authenticated: true,
      projectId: req.gatewayAuth!.projectId,
      keyId: req.gatewayAuth!.keyId,
      rpmLimit: req.gatewayAuth!.rpmLimit,
    });
  });

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Gateway route not found or scheduled for Phase 3.',
      },
    });
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    deps.logger.error(
      {
        err: err instanceof Error ? { name: err.name, message: err.message } : 'Unknown error',
        path: req.path,
        method: req.method,
      },
      'Unhandled gateway error',
    );
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected gateway error occurred.',
      },
    });
  });

  return app;
}
