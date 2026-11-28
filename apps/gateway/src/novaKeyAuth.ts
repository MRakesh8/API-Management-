import type { NextFunction, Request, Response } from 'express';
import {
  extractRows,
  lookupGatewayProjectKey,
  sql,
  touchGatewayProjectKey,
  type DatabaseConnection,
} from '@nova/database';
import type { Logger } from '@nova/observability';
import type { NovaRedisCache } from '@nova/redis';
import {
  hashNovaProjectApiKey,
  isValidNovaProjectApiKeyFormat,
  verifyPlaygroundToken,
} from '@nova/security';

export interface GatewayAuthContext {
  projectId: string;
  keyId: string;
  rpmLimit: number;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      gatewayAuth?: GatewayAuthContext;
    }
  }
}

function extractNovaApiKey(req: Request): string | null {
  const authHeader = req.header('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.length > 0) return token;
  }

  const googHeader = req.header('x-goog-api-key');
  if (googHeader && googHeader.trim().length > 0) {
    return googHeader.trim();
  }

  return null;
}

/**
 * Authenticates external developer API calls using a NOVA Project API Key.
 * Completely independent of Google browser OAuth sessions.
 */
export function createNovaKeyAuthMiddleware(deps: {
  dbConn: DatabaseConnection;
  cache: NovaRedisCache;
  apiKeyPepper: string;
  logger: Logger;
}) {
  return async function novaKeyAuth(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    const token = extractNovaApiKey(req);
    if (!token || !isValidNovaProjectApiKeyFormat(token)) {
      res.status(401).json({
        error: {
          code: 'INVALID_API_KEY',
          message: 'A valid NOVA Project API key is required via Authorization: Bearer or x-goog-api-key.',
        },
      });
      return;
    }

    // Direct playground token verification
    const pgPayload = verifyPlaygroundToken(token, deps.apiKeyPepper);
    if (pgPayload) {
      const cacheKey = `pg_auth:${pgPayload.projectId}:${pgPayload.keyId || 'all'}`;
      let pgRecord = await deps.cache.getProjectKey(cacheKey);

      if (!pgRecord) {
        const rows = extractRows<{
          project_id: string;
          project_status: string;
          project_rpm_limit: number;
          user_status: string;
        }>(
          await deps.dbConn.db.execute(sql`
            SELECT p.id as project_id, p.status as project_status, p.rpm_limit as project_rpm_limit, u.status as user_status
            FROM projects p
            JOIN users u ON u.id = p.owner_user_id
            WHERE p.id = ${pgPayload.projectId}::uuid
            LIMIT 1
          `),
        );
        const proj = rows[0];
        if (!proj || proj.project_status !== 'active' || proj.user_status !== 'active') {
          res.status(403).json({
            error: {
              code: 'PROJECT_INACTIVE',
              message: 'Target project is not active or account is suspended.',
            },
          });
          return;
        }

        pgRecord = {
          keyId: pgPayload.keyId || 'playground-session',
          projectId: proj.project_id,
          keyStatus: 'active',
          keyExpiresAtIso: new Date(pgPayload.expiresAt).toISOString(),
          revokedAtIso: null,
          rpmOverride: null,
          projectStatus: proj.project_status,
          projectRpmLimit: proj.project_rpm_limit,
          userStatus: proj.user_status,
        };
        await deps.cache.setProjectKey(cacheKey, pgRecord);
      }

      req.gatewayAuth = {
        projectId: pgRecord.projectId,
        keyId: pgRecord.keyId,
        rpmLimit: pgRecord.rpmOverride ?? pgRecord.projectRpmLimit,
      };
      next();
      return;
    }

    const keyHash = hashNovaProjectApiKey(token, deps.apiKeyPepper);
    let record = await deps.cache.getProjectKey(keyHash);

    if (!record) {
      const dbKey = await lookupGatewayProjectKey(deps.dbConn.db, keyHash);
      if (!dbKey) {
        res.status(401).json({
          error: {
            code: 'INVALID_API_KEY',
            message: 'Invalid NOVA Project API key.',
          },
        });
        return;
      }

      record = {
        keyId: dbKey.keyId,
        projectId: dbKey.projectId,
        keyStatus: dbKey.keyStatus,
        keyExpiresAtIso: dbKey.keyExpiresAt ? dbKey.keyExpiresAt.toISOString() : null,
        revokedAtIso: dbKey.revokedAt ? dbKey.revokedAt.toISOString() : null,
        rpmOverride: dbKey.rpmOverride,
        projectStatus: dbKey.projectStatus,
        projectRpmLimit: dbKey.projectRpmLimit,
        userStatus: dbKey.userStatus,
      };
      await deps.cache.setProjectKey(keyHash, record);
    }

    if (record.keyStatus !== 'active' || record.revokedAtIso !== null) {
      res.status(401).json({
        error: {
          code: 'API_KEY_REVOKED',
          message: 'This NOVA Project API key has been revoked.',
        },
      });
      return;
    }

    if (record.keyExpiresAtIso !== null && Date.parse(record.keyExpiresAtIso) <= Date.now()) {
      res.status(401).json({
        error: {
          code: 'API_KEY_EXPIRED',
          message: 'This NOVA Project API key has expired.',
        },
      });
      return;
    }

    if (record.userStatus !== 'active') {
      res.status(403).json({
        error: {
          code: 'USER_INACTIVE',
          message: 'The account owning this project is suspended or inactive.',
        },
      });
      return;
    }

    if (record.projectStatus !== 'active') {
      res.status(403).json({
        error: {
          code: 'PROJECT_INACTIVE',
          message: 'The target NOVA Project is archived or inactive.',
        },
      });
      return;
    }

    req.gatewayAuth = {
      projectId: record.projectId,
      keyId: record.keyId,
      rpmLimit: record.rpmOverride ?? record.projectRpmLimit,
    };

    // Debounced non-blocking last_used_at update (at most once per 60s per key)
    void deps.cache
      .shouldTouchProjectKey(record.keyId, 60)
      .then((shouldTouch) => {
        if (shouldTouch) {
          return touchGatewayProjectKey(deps.dbConn.db, record.keyId);
        }
        return undefined;
      })
      .catch((err: unknown) => {
        deps.logger.warn(
          { err: err instanceof Error ? err.message : 'touch failed' },
          'Failed to update last_used_at',
        );
      });

    next();
  };
}
