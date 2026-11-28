import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import type { DatabaseConnection } from '@nova/database';
import type { Logger } from '@nova/observability';
import { NovaRedisCache, type RedisStoreClient } from '@nova/redis';
import type { ControlPlaneConfig } from './config.js';
import {
  createErrorHandler,
  createOptionalSessionMiddleware,
} from './middleware.js';
import { createGoogleOidcProvider, type GoogleOidcProvider } from './oidcClient.js';
import { createAnalyticsRoutes } from './routes/analytics.routes.js';
import { createAuthRoutes } from './routes/auth.routes.js';
import { createCredentialRoutes } from './routes/credentials.routes.js';
import { createGroupRoutes } from './routes/groups.routes.js';
import { createHealthRoutes } from './routes/health.routes.js';
import { createProjectRoutes } from './routes/projects.routes.js';
import { createProviderRoutes } from './routes/providers.routes.js';
import { createPublicRoutes } from './routes/public.routes.js';

export interface ControlPlaneDeps {
  config: ControlPlaneConfig;
  dbConn: DatabaseConnection;
  redis: RedisStoreClient;
  logger: Logger;
  oidcProvider?: GoogleOidcProvider;
  disableRateLimit?: boolean;
  fetchImpl?: typeof fetch;
  lookupFn?: (hostname: string, options: { all: boolean }) => Promise<Array<{ address: string; family: number }>>;
}

export function createControlPlaneApp(deps: ControlPlaneDeps): Express {
  const app = express();
  const cache = new NovaRedisCache(deps.redis);
  const oidcProvider = deps.oidcProvider ?? createGoogleOidcProvider(deps.config);

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: deps.config.corsOrigins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  if (!deps.disableRateLimit) {
    app.use(
      '/api/cp/auth',
      rateLimit({
        windowMs: 60 * 1000,
        limit: 60,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
      }),
    );
  }

  app.use(
    createOptionalSessionMiddleware({
      dbConn: deps.dbConn,
      cache,
      sessionSecret: deps.config.sessionSecret,
    }),
  );

  app.use('/api/cp', createPublicRoutes({ dbConn: deps.dbConn, redis: deps.redis }));
  app.use(
    '/api/cp/public/providers',
    createProviderRoutes({
      dbConn: deps.dbConn,
    }),
  );
  app.use(
    '/api/cp/auth',
    createAuthRoutes({
      config: deps.config,
      dbConn: deps.dbConn,
      cache,
      oidcProvider,
      logger: deps.logger,
    }),
  );
  app.use(
    '/api/cp',
    createProjectRoutes({
      config: deps.config,
      dbConn: deps.dbConn,
      cache,
    }),
  );
  app.use(
    '/api/cp',
    createCredentialRoutes({
      config: deps.config,
      dbConn: deps.dbConn,
      cache,
      disableRateLimit: deps.disableRateLimit,
    }),
  );
  app.use(
    '/api/cp',
    createGroupRoutes({
      config: deps.config,
      dbConn: deps.dbConn,
      cache,
    }),
  );
  app.use(
    '/api/cp',
    createHealthRoutes({
      config: deps.config,
      dbConn: deps.dbConn,
      cache,
      logger: deps.logger,
      disableRateLimit: deps.disableRateLimit,
      fetchImpl: deps.fetchImpl,
      lookupFn: deps.lookupFn,
    }),
  );
  app.use(
    '/api/cp',
    createAnalyticsRoutes({
      config: deps.config,
      dbConn: deps.dbConn,
    }),
  );

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } });
  });

  app.use(createErrorHandler(deps.logger));
  return app;
}
