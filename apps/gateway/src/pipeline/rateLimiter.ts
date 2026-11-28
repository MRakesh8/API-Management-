import type { NextFunction, Request, Response } from 'express';
import type { NovaRedisCache } from '@nova/redis';

export function createGatewayRateLimitMiddleware(cache: NovaRedisCache) {
  return async function gatewayRateLimiter(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    const auth = req.gatewayAuth;
    if (!auth) {
      return next();
    }

    const limit = auth.rpmLimit;
    if (!limit || limit <= 0) {
      return next();
    }

    const identifier = `gw:${auth.keyId}`;
    const result = await cache.checkRateLimit(identifier, limit, 60);

    res.setHeader('X-RateLimit-Limit', limit);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, limit - result.current));
    res.setHeader('X-RateLimit-Reset', result.resetInSeconds);

    if (!result.allowed) {
      res.setHeader('Retry-After', result.resetInSeconds);
      res.status(429).json({
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: `Rate limit of ${limit} requests per minute exceeded. Please retry after ${result.resetInSeconds} seconds.`,
          type: 'RATE_LIMIT_EXCEEDED',
          retryAfter: result.resetInSeconds,
        },
      });
      return;
    }

    next();
  };
}
