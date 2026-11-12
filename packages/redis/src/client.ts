import { Redis } from 'ioredis';

export interface RedisStoreClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, expiryMode: 'EX', ttlSeconds: number): Promise<unknown>;
  setNxEx(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  del(...keys: string[]): Promise<number>;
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

  async ping(): Promise<string> {
    return 'PONG';
  }

  async quit(): Promise<string> {
    this.store.clear();
    return 'OK';
  }
}
