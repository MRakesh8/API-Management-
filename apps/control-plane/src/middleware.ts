import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import {
  lookupSessionByTokenHash,
  type DatabaseConnection,
} from '@nova/database';
import { type Logger } from '@nova/observability';
import { type NovaRedisCache } from '@nova/redis';
import { hashSessionToken, verifyCsrfToken } from '@nova/security';

export const SESSION_COOKIE_NAME = 'nova_sid';
export const OAUTH_TX_COOKIE_NAME = 'nova_oauth_tx';

export interface AuthenticatedSessionContext {
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  csrfSecretHash: string;
  sessionTokenHash: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authSession?: AuthenticatedSessionContext;
    }
  }
}

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function createOptionalSessionMiddleware(deps: {
  dbConn: DatabaseConnection;
  cache: NovaRedisCache;
  sessionSecret: string;
}) {
  return async function optionalSessionMiddleware(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (typeof rawToken !== 'string' || rawToken.length < 16) {
      next();
      return;
    }

    const tokenHash = hashSessionToken(rawToken, deps.sessionSecret);

    // 1. Check Redis session cache first
    const cached = await deps.cache.getSession(tokenHash);
    if (cached) {
      if (Date.parse(cached.expiresAtIso) > Date.now() && cached.userStatus === 'active') {
        req.authSession = {
          sessionId: cached.sessionId,
          userId: cached.userId,
          email: cached.email,
          displayName: cached.displayName,
          avatarUrl: cached.avatarUrl,
          csrfSecretHash: cached.csrfSecretHash,
          sessionTokenHash: tokenHash,
        };
        next();
        return;
      }
      await deps.cache.invalidateSession(tokenHash);
    }

    // 2. Fallback to PostgreSQL authoritative session lookup
    const dbSession = await lookupSessionByTokenHash(deps.dbConn.db, tokenHash);
    if (
      !dbSession ||
      dbSession.revokedAt !== null ||
      dbSession.expiresAt.getTime() <= Date.now() ||
      dbSession.userStatus !== 'active'
    ) {
      next();
      return;
    }

    await deps.cache.setSession(tokenHash, {
      sessionId: dbSession.sessionId,
      userId: dbSession.userId,
      email: dbSession.email,
      displayName: dbSession.displayName,
      avatarUrl: dbSession.avatarUrl,
      csrfSecretHash: dbSession.csrfSecretHash,
      expiresAtIso: dbSession.expiresAt.toISOString(),
      userStatus: dbSession.userStatus,
    });

    req.authSession = {
      sessionId: dbSession.sessionId,
      userId: dbSession.userId,
      email: dbSession.email,
      displayName: dbSession.displayName,
      avatarUrl: dbSession.avatarUrl,
      csrfSecretHash: dbSession.csrfSecretHash,
      sessionTokenHash: tokenHash,
    };

    next();
  };
}

export function requireUserAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.authSession) {
    next(new HttpError(401, 'AUTHENTICATION_REQUIRED', 'Sign in with Google to access this resource.'));
    return;
  }
  next();
}

export function createRequireCsrfMiddleware(sessionSecret: string) {
  return function requireCsrf(req: Request, _res: Response, next: NextFunction): void {
    if (!req.authSession) {
      next(new HttpError(401, 'AUTHENTICATION_REQUIRED', 'Authentication required.'));
      return;
    }
    const headerToken = req.header('x-csrf-token');
    if (!verifyCsrfToken(headerToken, req.authSession.csrfSecretHash, sessionSecret)) {
      next(new HttpError(403, 'CSRF_INVALID', 'Invalid or missing CSRF token.'));
      return;
    }
    next();
  };
}

export function createErrorHandler(logger: Logger) {
  return function errorHandler(
    err: unknown,
    req: Request,
    res: Response,
    _next: NextFunction,
  ): void {
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
      });
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed.',
          details: err.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
      });
      return;
    }

    logger.error(
      {
        err: err instanceof Error ? { name: err.name, message: err.message } : 'Unknown error',
        path: req.path,
        method: req.method,
      },
      'Unhandled control-plane error',
    );

    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
      },
    });
  };
}
