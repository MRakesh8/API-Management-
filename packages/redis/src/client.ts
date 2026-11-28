import { Redis } from 'ioredis';

export interface RedisStoreClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, expiryMode: 'EX', ttlSeconds: number): Promise<unknown>;
  setNxEx(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  del(...keys: string[]): Promise<number>;
  incr(key: string): Promise<number>;
  expire(key: string, ttlSeconds: number): Promise<number>;
  ping(): Promise<string>;
  quit(): Promise<unknown>;
}

export function wrapIoredisClient(client: Redis): RedisStoreClient {
  return {
    get: (key) => client.get(key),
    set: (key, value, expiryMode, ttlSeconds) => client.set(key, value, expiryMode, ttlSeconds),
    setNxEx: async (key, value, ttlSeconds) => {
      const res = await client.set(key, value, 'EX', ttlSeconds, 'NX');
      return res === 'OK';
    },
    del: (...keys) => client.del(...keys),
    incr: (key) => client.incr(key),
    expire: (key, ttlSeconds) => client.expire(key, ttlSeconds),
    ping: () => client.ping(),
    quit: () => client.quit(),
  };
}

/**
 * Creates a configured ioredis-backed RedisStoreClient for runtime services.
 */
export function createRedisClient(redisUrl: string): RedisStoreClient {
  const raw = new Redis(redisUrl, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    retryStrategy(times) {
      if (times > 2) return null;
      return Math.min(times * 100, 2000);
    },
  });
  raw.on('error', () => {
    // Suppress unhandled error event crashes when external Redis is offline
  });
  return wrapIoredisClient(raw);
}

export async function checkRedisHealth(client: RedisStoreClient): Promise<'up' | 'down'> {
  try {
    const res = await client.ping();
    return res === 'PONG' ? 'up' : 'down';
  } catch {
    return 'down';
  }
}

export interface CachedSessionRecord {
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  csrfSecretHash: string;
  expiresAtIso: string;
  userStatus: string;
}

export interface CachedProjectKeyRecord {
  keyId: string;
  projectId: string;
  keyStatus: string;
  keyExpiresAtIso: string | null;
  revokedAtIso: string | null;
  rpmOverride: number | null;
  projectStatus: string;
  projectRpmLimit: number;
  userStatus: string;
}

export class NovaRedisCache {
  private readonly SESSION_TTL_SEC = 120;
  private readonly PROJECT_KEY_TTL_SEC = 60;

  constructor(private readonly client: RedisStoreClient) {}

  private sessionKey(tokenHash: string): string {
    return `nova:sess:${tokenHash}`;
  }

  private projectKeyCacheKey(keyHash: string): string {
    return `nova:pk:${keyHash}`;
  }

  private projectKeyTouchDebounceKey(keyId: string): string {
    return `nova:pk_touch:${keyId}`;
  }

  private healthLockKey(credentialId: string): string {
    return `nova:health:lock:${credentialId}`;
  }

  private healthSchedulerLockKey(): string {
    return `nova:health:scheduler:lock`;
  }

  private credentialHealthKey(credentialId: string): string {
    return `nova:health:cred:${credentialId}`;
  }

  private cbFailsKey(targetKey: string): string {
    return `nova:cb:${targetKey}:fails`;
  }

  private cbOpenKey(targetKey: string): string {
    return `nova:cb:${targetKey}:open`;
  }

  private cbTrippedKey(targetKey: string): string {
    return `nova:cb:${targetKey}:tripped`;
  }

  private cbHalfOpenLockKey(targetKey: string): string {
    return `nova:cb:${targetKey}:halfopen_lock`;
  }

  async getCircuitBreakerState(targetKey: string): Promise<CircuitBreakerStatus> {
    try {
      const isOpen = await this.client.get(this.cbOpenKey(targetKey));
      if (isOpen !== null) {
        return { state: 'open', failureCount: 0 };
      }
      const wasTripped = await this.client.get(this.cbTrippedKey(targetKey));
      if (wasTripped !== null) {
        return { state: 'half-open', failureCount: 0 };
      }
      const rawFails = await this.client.get(this.cbFailsKey(targetKey));
      const failureCount = rawFails ? parseInt(rawFails, 10) : 0;
      return { state: 'closed', failureCount };
    } catch {
      return { state: 'closed', failureCount: 0 };
    }
  }

  async recordCircuitBreakerFailure(
    targetKey: string,
    threshold = 3,
    windowSec = 60,
    cooldownSec = 30,
    isHalfOpenProbe?: boolean,
  ): Promise<{ state: CircuitBreakerState; failureCount: number }> {
    try {
      const failsKey = this.cbFailsKey(targetKey);
      const openKey = this.cbOpenKey(targetKey);
      const trippedKey = this.cbTrippedKey(targetKey);
      const lockKey = this.cbHalfOpenLockKey(targetKey);

      // Detect if this failure occurred during a half-open recovery trial
      let isHalfOpen = isHalfOpenProbe === true;
      if (!isHalfOpen && isHalfOpenProbe === undefined) {
        const isOpen = await this.client.get(openKey);
        const wasTripped = await this.client.get(trippedKey);
        isHalfOpen = isOpen === null && wasTripped !== null;
      }

      if (isHalfOpen) {
        // Recovery probe failed: immediately re-open with full cooldown and clear probe lock
        await this.client.set(openKey, '1', 'EX', cooldownSec);
        await this.client.set(trippedKey, '1', 'EX', cooldownSec + 60);
        await this.client.del(failsKey, lockKey);
        return { state: 'open', failureCount: 1 };
      }

      const count = await this.client.incr(failsKey);
      if (count === 1) {
        await this.client.expire(failsKey, windowSec);
      }
      if (count >= threshold) {
        await this.client.set(openKey, '1', 'EX', cooldownSec);
        await this.client.set(trippedKey, '1', 'EX', cooldownSec + 60);
        await this.client.del(failsKey, lockKey);
        return { state: 'open', failureCount: count };
      }
      return { state: 'closed', failureCount: count };
    } catch {
      return { state: 'closed', failureCount: 0 };
    }
  }

  async recordCircuitBreakerSuccess(targetKey: string): Promise<void> {
    try {
      await this.client.del(
        this.cbFailsKey(targetKey),
        this.cbOpenKey(targetKey),
        this.cbTrippedKey(targetKey),
        this.cbHalfOpenLockKey(targetKey),
      );
    } catch {
      // non-fatal
    }
  }

  async acquireHalfOpenProbeLock(targetKey: string, ttlSeconds = 15): Promise<boolean> {
    try {
      return await this.client.setNxEx(this.cbHalfOpenLockKey(targetKey), '1', ttlSeconds);
    } catch {
      return false;
    }
  }

  async releaseHalfOpenProbeLock(targetKey: string): Promise<void> {
    try {
      await this.client.del(this.cbHalfOpenLockKey(targetKey));
    } catch {
      // non-fatal
    }
  }

  async acquireHealthCheckLock(credentialId: string, ttlSeconds = 30): Promise<boolean> {
    try {
      return await this.client.setNxEx(this.healthLockKey(credentialId), '1', ttlSeconds);
    } catch {
      return false;
    }
  }

  async releaseHealthCheckLock(credentialId: string): Promise<void> {
    try {
      await this.client.del(this.healthLockKey(credentialId));
    } catch {
      // non-fatal
    }
  }

  async acquireSchedulerLock(ttlSeconds = 50): Promise<boolean> {
    try {
      return await this.client.setNxEx(this.healthSchedulerLockKey(), '1', ttlSeconds);
    } catch {
      return false;
    }
  }

  async getCachedCredentialHealth(credentialId: string): Promise<Record<string, unknown> | null> {
    try {
      const raw = await this.client.get(this.credentialHealthKey(credentialId));
      if (!raw) return null;
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  async setCachedCredentialHealth(
    credentialId: string,
    data: Record<string, unknown>,
    ttlSeconds = 60,
  ): Promise<void> {
    try {
      await this.client.set(
        this.credentialHealthKey(credentialId),
        JSON.stringify(data),
        'EX',
        ttlSeconds,
      );
    } catch {
      // non-fatal
    }
  }

  async getSession(tokenHash: string): Promise<CachedSessionRecord | null> {
    try {
      const raw = await this.client.get(this.sessionKey(tokenHash));
      if (!raw) return null;
      return JSON.parse(raw) as CachedSessionRecord;
    } catch {
      return null;
    }
  }

  async setSession(tokenHash: string, record: CachedSessionRecord): Promise<void> {
    try {
      const ttlMs = Date.parse(record.expiresAtIso) - Date.now();
      const ttlSec = Math.max(1, Math.min(this.SESSION_TTL_SEC, Math.floor(ttlMs / 1000)));
      await this.client.set(this.sessionKey(tokenHash), JSON.stringify(record), 'EX', ttlSec);
    } catch {
      // Cache write errors must never break auth flow; DB remains source of truth
    }
  }

  async invalidateSession(tokenHash: string): Promise<void> {
    try {
      await this.client.del(this.sessionKey(tokenHash));
    } catch {
      // Best-effort invalidation when cache is unreachable
    }
  }

  async getProjectKey(keyHash: string): Promise<CachedProjectKeyRecord | null> {
    try {
      const raw = await this.client.get(this.projectKeyCacheKey(keyHash));
      if (!raw) return null;
      return JSON.parse(raw) as CachedProjectKeyRecord;
    } catch {
      return null;
    }
  }

  async setProjectKey(keyHash: string, record: CachedProjectKeyRecord): Promise<void> {
    try {
      await this.client.set(
        this.projectKeyCacheKey(keyHash),
        JSON.stringify(record),
        'EX',
        this.PROJECT_KEY_TTL_SEC,
      );
    } catch {
      // Non-fatal cache write failure
    }
  }

  async invalidateProjectKey(keyHash: string): Promise<void> {
    try {
      await this.client.del(this.projectKeyCacheKey(keyHash));
    } catch {
      // Non-fatal
    }
  }

  /**
   * Debounces last_used_at database writes to at most once per `debounceSeconds`
   * per key ID, avoiding Postgres write amplification under high traffic.
   */
  async shouldTouchProjectKey(keyId: string, debounceSeconds = 60): Promise<boolean> {
    try {
      return await this.client.setNxEx(
        this.projectKeyTouchDebounceKey(keyId),
        '1',
        debounceSeconds,
      );
    } catch {
      return false;
    }
  }

  /**
   * Sliding/fixed-window rate limiting by unique identifier (e.g. project key ID).
   * Returns whether the request is allowed and metadata for HTTP response headers.
   */
  async checkRateLimit(
    identifier: string,
    limit: number,
    windowSeconds = 60,
  ): Promise<RateLimitResult> {
    try {
      const key = `nova:rl:${identifier}`;
      const current = await this.client.incr(key);
      if (current === 1) {
        await this.client.expire(key, windowSeconds);
      }
      return {
        allowed: current <= limit,
        current,
        limit,
        resetInSeconds: windowSeconds,
      };
    } catch {
      // Fail-open if Redis is unreachable to avoid blocking traffic
      return {
        allowed: true,
        current: 1,
        limit,
        resetInSeconds: windowSeconds,
      };
    }
  }
}

export type CircuitBreakerState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerStatus {
  state: CircuitBreakerState;
  failureCount: number;
}

export interface RateLimitResult {
  allowed: boolean;
  current: number;
  limit: number;
  resetInSeconds: number;
}

/**
 * In-memory RedisStoreClient implementation strictly for isolated unit/integration tests
 * when an external Redis server is not provisioned.
 */
export class InMemoryRedisClient implements RedisStoreClient {
  private readonly store = new Map<string, { value: string; expiresAt: number | null }>();

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, expiryMode?: 'EX', ttlSeconds?: number): Promise<string> {
    const expiresAt =
      expiryMode === 'EX' && typeof ttlSeconds === 'number'
        ? Date.now() + ttlSeconds * 1000
        : null;
    this.store.set(key, { value, expiresAt });
    return 'OK';
  }

  async setNxEx(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    const existing = await this.get(key);
    if (existing !== null) {
      return false;
    }
    await this.set(key, value, 'EX', ttlSeconds);
    return true;
  }

  async del(...keys: string[]): Promise<number> {
    let count = 0;
    for (const k of keys) {
      if (this.store.delete(k)) count += 1;
    }
    return count;
  }

  async incr(key: string): Promise<number> {
    const currentStr = await this.get(key);
    const currentNum = currentStr !== null ? parseInt(currentStr, 10) : 0;
    const nextVal = currentNum + 1;
    const entry = this.store.get(key);
    const expiresAt = entry?.expiresAt ?? null;
    this.store.set(key, { value: String(nextVal), expiresAt });
    return nextVal;
  }

  async expire(key: string, ttlSeconds: number): Promise<number> {
    const entry = this.store.get(key);
    if (!entry) return 0;
    entry.expiresAt = Date.now() + ttlSeconds * 1000;
    return 1;
  }

  async ping(): Promise<string> {
    return 'PONG';
  }

  async quit(): Promise<string> {
    this.store.clear();
    return 'OK';
  }
}
