import path from 'node:path';
import {
  assertNonSuperuserDbRole,
  createPgDatabase,
  createPgliteTestDatabase,
  loadWorkspaceEnv,
  redactConnectionUrl,
  validateDatabaseUrl,
  type DatabaseConnection,
} from '@nova/database';
import { createLogger } from '@nova/observability';
import { createRedisClient, InMemoryRedisClient, type RedisStoreClient } from '@nova/redis';
import { createGatewayApp } from './app.js';
import { loadGatewayConfig } from './config.js';

async function start(): Promise<void> {
  loadWorkspaceEnv();
  const config = loadGatewayConfig();
  const logger = createLogger({ service: 'gateway' });

  let dbConn: DatabaseConnection;
  let redis: RedisStoreClient;

  try {
    const validatedDb = validateDatabaseUrl(config.databaseUrl, 'GATEWAY_DATABASE_URL');
    const candidateDb = createPgDatabase(validatedDb.url);
    try {
      const roleInfo = await assertNonSuperuserDbRole(candidateDb);
      logger.info(
        { dbRole: roleInfo.currentUser, dbTarget: validatedDb.redacted },
        'Gateway DB role verified (NOBYPASSRLS)',
      );
      dbConn = candidateDb;
    } catch (dbErr) {
      await candidateDb.close().catch(() => undefined);
      throw dbErr;
    }
  } catch (err) {
    if (config.nodeEnv === 'development' || process.env['USE_PGLITE'] === 'true') {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'PostgreSQL connection refused; starting embedded persistent PGlite database in .data/pglite for local development',
      );
      const dataDir = path.resolve(process.cwd(), '.data/pglite');
      dbConn = await createPgliteTestDatabase(dataDir);
      logger.info('Gateway: Embedded persistent PGlite database initialized');
    } else {
      logger.error(
        {
          dbTarget: redactConnectionUrl(config.databaseUrl),
          err: err instanceof Error ? err.message : String(err),
        },
        'Gateway failed to initialize PostgreSQL connection on startup',
      );
      throw err;
    }
  }

  try {
    const candidateRedis = createRedisClient(config.redisUrl);
    try {
      const pingRes = await Promise.race([
        candidateRedis.ping(),
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error('Redis ping timeout')), 5_000)),
      ]);
      if (pingRes !== 'PONG') throw new Error('Redis ping did not return PONG');
      redis = candidateRedis;
    } catch (redisErr) {
      await candidateRedis.quit().catch(() => undefined);
      throw redisErr;
    }
  } catch (err) {
    if (config.nodeEnv === 'development') {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Redis connection refused; starting embedded in-memory Redis client for local development',
      );
      redis = new InMemoryRedisClient();
    } else {
      logger.error(
        {
          redisTarget: redactConnectionUrl(config.redisUrl),
          err: err instanceof Error ? err.message : String(err),
        },
        'Gateway failed to initialize Redis connection on startup',
      );
      throw err;
    }
  }

  const app = createGatewayApp({
    config,
    dbConn,
    redis,
    logger,
  });

  const server = app.listen(config.port, '0.0.0.0', () => {
    logger.info({ host: '0.0.0.0', port: config.port, env: config.nodeEnv }, 'NOVA AI Gateway listening');
  });

  const shutdown = async () => {
    logger.info('Shutting down NOVA Gateway...');
    server.close();
    await redis.quit().catch(() => undefined);
    await dbConn.close().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err: unknown) => {
  process.stderr.write(`Gateway fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
