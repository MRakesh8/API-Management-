import crypto from 'node:crypto';
import { constantTimeEqualHex, hmacSha256Hex } from './crypto.js';

export type NovaKeyEnvironment = 'live' | 'test';

const PREFIX_BY_ENV: Record<NovaKeyEnvironment, string> = {
  live: 'nova_pk_live_',
  test: 'nova_pk_test_',
};

const NOVA_KEY_REGEX = /^nova_pk_(live|test)_[A-Za-z0-9_-]{32,256}$/;

export interface GeneratedNovaProjectKey {
  plaintext: string;
  keyPrefix: string;
  keyLast4: string;
  keyHash: string;
}

export interface PlaygroundTokenPayload {
  projectId: string;
  keyId?: string;
  expiresAt: number;
}

export function createPlaygroundToken(
  payload: { projectId: string; keyId?: string; expiresInMs?: number },
  pepper: string,
): string {
  const expiresAt = Date.now() + (payload.expiresInMs ?? 24 * 60 * 60 * 1000);
  const data = JSON.stringify({
    p: payload.projectId,
    k: payload.keyId || '',
    e: expiresAt,
  });
  const encoded = Buffer.from(data).toString('base64url');
  const sig = hmacSha256Hex(pepper, `pg:${encoded}`).slice(0, 32);
  return `nova_pk_live_pg_${encoded}_${sig}`;
}

export function verifyPlaygroundToken(
  token: string,
  pepper: string,
): PlaygroundTokenPayload | null {
  if (!token.startsWith('nova_pk_live_pg_')) return null;
  const rest = token.slice('nova_pk_live_pg_'.length);
  const lastUnderscore = rest.lastIndexOf('_');
  if (lastUnderscore <= 0) return null;

  const encoded = rest.slice(0, lastUnderscore);
  const sig = rest.slice(lastUnderscore + 1);
  const expectedSig = hmacSha256Hex(pepper, `pg:${encoded}`).slice(0, 32);
  if (!constantTimeEqualHex(sig, expectedSig)) return null;

  try {
    const raw = Buffer.from(encoded, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw);
    if (!parsed.p || typeof parsed.e !== 'number' || parsed.e <= Date.now()) {
      return null;
    }
    return {
      projectId: parsed.p,
      keyId: parsed.k || undefined,
      expiresAt: parsed.e,
    };
  } catch {
    return null;
  }
}

/**
 * Generates a 256-bit cryptographically random NOVA Project API Key.
 * Only `keyHash`, `keyPrefix`, and `keyLast4` should ever be persisted.
 */
export function generateNovaProjectApiKey(
  pepper: string,
  env: NovaKeyEnvironment = 'live',
): GeneratedNovaProjectKey {
  if (pepper.length < 32) {
    throw new Error('API key pepper must be at least 32 characters.');
  }
  const envPrefix = PREFIX_BY_ENV[env];
  const randomSecret = crypto.randomBytes(32).toString('base64url');
  const plaintext = `${envPrefix}${randomSecret}`;
  const keyPrefix = plaintext.slice(0, envPrefix.length + 6);
  const keyLast4 = plaintext.slice(-4);
  const keyHash = hashNovaProjectApiKey(plaintext, pepper);

  return {
    plaintext,
    keyPrefix,
    keyLast4,
    keyHash,
  };
}

export function isValidNovaProjectApiKeyFormat(token: string): boolean {
  return NOVA_KEY_REGEX.test(token);
}

export function hashNovaProjectApiKey(plaintext: string, pepper: string): string {
  return hmacSha256Hex(pepper, plaintext);
}

export function verifyNovaProjectApiKey(
  plaintext: string,
  expectedHash: string,
  pepper: string,
): boolean {
  if (!isValidNovaProjectApiKeyFormat(plaintext)) {
    return false;
  }
  const actualHash = hashNovaProjectApiKey(plaintext, pepper);
  return constantTimeEqualHex(actualHash, expectedHash);
}
