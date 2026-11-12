import { Router } from 'express';
import type { DatabaseConnection } from '@nova/database';
import { checkRedisHealth, type RedisStoreClient } from '@nova/redis';

export function createPublicRoutes(deps: {
  dbConn: DatabaseConnection;
  redis: RedisStoreClient;
}): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    const [dbOk, redisStatus] = await Promise.all([
      deps.dbConn.ping(),
      checkRedisHealth(deps.redis),
    ]);
    const ok = dbOk && redisStatus === 'up';
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      service: 'control-plane',
      db: dbOk ? 'up' : 'down',
      redis: redisStatus,
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * Public Guest-First Overview Endpoint.
   * Strictly returns curated platform showcase/demo metrics — NEVER private user records.
   */
  router.get('/public/overview', (_req, res) => {
    res.json({
      isDemoData: true,
      banner:
        'Public Platform Preview — Showing sample telemetry and architecture status. Sign in with Google only when creating projects or managing credentials.',
      gatewayStatus: {
        routingPolicy: 'HYBRID',
        supportedInterfaces: [
          { protocol: 'OpenAI-Compatible', endpoints: ['/v1/chat/completions', '/v1/models'] },
          {
            protocol: 'Gemini-Native',
            endpoints: [
              '/v1beta/models/{model}:generateContent',
              '/v1beta/models/{model}:streamGenerateContent',
            ],
          },
          { protocol: 'Gateway Health', endpoints: ['/v1/health'] },
        ],
        providers: [
          { slug: 'gemini', name: 'Google Gemini', phaseStatus: 'Primary (Phase 3)' },
          { slug: 'openai', name: 'OpenAI', phaseStatus: 'Extensible Adapter (Phase 3+)' },
          { slug: 'groq', name: 'Groq', phaseStatus: 'Extensible Adapter (Phase 3+)' },
        ],
      },
      sampleHealthWeights: [
        { metric: 'Response Speed', weightPercent: 25 },
        { metric: 'Success Rate', weightPercent: 25 },
        { metric: 'Availability', weightPercent: 20 },
        { metric: 'Rate-Limit & Quota Health', weightPercent: 15 },
        { metric: 'Stability', weightPercent: 10 },
        { metric: 'Streaming Performance', weightPercent: 5 },
      ],
      demoGroupSnapshot: {
        groupName: 'Sample Production Pool (Demo)',
        status: 'Healthy',
        groupScore: 93.4,
        eligibleCount: 3,
        totalCount: 4,
        availabilityPercent: 75,
        credentials: [
          {
            alias: 'Gemini Primary Key #1 (Demo)',
            rank: 1,
            score: 96.2,
            circuit: 'CLOSED',
            eligible: true,
            p95LatencyMs: 410,
          },
          {
            alias: 'Gemini Secondary Key #2 (Demo)',
            rank: 2,
            score: 91.8,
            circuit: 'CLOSED',
            eligible: true,
            p95LatencyMs: 530,
          },
          {
            alias: 'Gemini Overflow Key #3 (Demo)',
            rank: 3,
            score: 88.5,
            circuit: 'CLOSED',
            eligible: true,
            p95LatencyMs: 620,
          },
          {
            alias: 'Backup Key #4 (Demo — 429 Cooldown)',
            rank: null,
            score: 42.0,
            circuit: 'OPEN',
            eligible: false,
            p95LatencyMs: 1450,
          },
        ],
      },
    });
  });

  return router;
}
