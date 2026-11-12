import {
  assertNonSuperuserDbRole,
  createPgDatabase,
  loadWorkspaceEnv,
} from '@nova/database';
import { createLogger } from '@nova/observability';
import { createRedisClient } from '@nova/redis';
import { createControlPlaneApp } from './app.js';
import { loadControlPlaneConfig } from './config.js';

async function start(): Promise<void> {
  loadWorkspaceEnv();
  const config = loadControlPlaneConfig();
  const logger = createLogger({ service: 'control-plane' });
  const dbConn = createPgDatabase(config.databaseUrl);
  const roleInfo = await assertNonSuperuserDbRole(dbConn);
  logger.info({ dbRole: roleInfo.currentUser }, 'Control Plane DB role verified (NOBYPASSRLS)');
  const redis = createRedisClient(config.redisUrl);

  const app = createControlPlaneApp({
    config,
    dbConn,
    redis,
    logger,
  });

  const server = app.listen(config.port, () => {
    logger.info({ port: config.port, env: config.nodeEnv }, 'NOVA Control Plane listening');
  });

  const shutdown = async () => {
    logger.info('Shutting down NOVA Control Plane...');
    server.close();
    await redis.quit().catch(() => undefined);
    await dbConn.close().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err: unknown) => {
  process.stderr.write(`Control plane fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
