import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { DatabaseConnection } from '@nova/database';
import type { Logger } from '@nova/observability';
import { checkRedisHealth, NovaRedisCache, type RedisStoreClient } from '@nova/redis';
import type { GatewayConfig } from './config.js';
import { createNovaKeyAuthMiddleware } from './novaKeyAuth.js';
import { createGatewayRateLimitMiddleware } from './pipeline/rateLimiter.js';
import { createChatRoutes } from './routes/chat.routes.js';
import { createGeminiRoutes } from './routes/gemini.routes.js';
import { createModelsRoutes } from './routes/models.routes.js';

export interface GatewayDeps {
  config: GatewayConfig;
  dbConn: DatabaseConnection;
  redis: RedisStoreClient;
  logger: Logger;
  fetchImpl?: typeof fetch;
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
  const rateLimiter = createGatewayRateLimitMiddleware(cache);

  const configuredCorsOrigins = deps.config.corsOrigins ?? ['*'];
  const isWildcardCors = configuredCorsOrigins.includes('*');
  app.use(
    cors({
      origin: isWildcardCors ? '*' : configuredCorsOrigins,
      credentials: isWildcardCors ? false : true,
    }),
  );
  app.use(helmet());
  app.use(express.json({ limit: '2mb' }));

  // 1. Health check (unauthenticated)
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

  // 2. Auth check (authenticated via NOVA key)
  app.get('/v1/auth-check', novaKeyAuth, (req, res) => {
    res.json({
      authenticated: true,
      projectId: req.gatewayAuth!.projectId,
      keyId: req.gatewayAuth!.keyId,
      rpmLimit: req.gatewayAuth!.rpmLimit,
    });
  });

  // 3. OpenAI-compatible Chat Completions
  app.use(
    '/v1',
    novaKeyAuth,
    rateLimiter,
    createChatRoutes({
      config: deps.config,
      dbConn: deps.dbConn,
      cache,
      logger: deps.logger,
      fetchImpl: deps.fetchImpl,
    }),
  );

  // 4. Models Catalog
  app.use('/v1', novaKeyAuth, createModelsRoutes({ dbConn: deps.dbConn }));

  // 5. Gemini-native compatibility
  app.use(
    '/v1beta',
    novaKeyAuth,
    rateLimiter,
    createGeminiRoutes({
      config: deps.config,
      dbConn: deps.dbConn,
      cache,
      logger: deps.logger,
      fetchImpl: deps.fetchImpl,
    }),
  );

  // 404 Fallback
  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Gateway route not found.',
      },
    });
  });

  // Error Handler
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
