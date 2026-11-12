import crypto from 'node:crypto';
import { constantTimeEqualHex, hmacSha256Hex } from './crypto.js';

export type NovaKeyEnvironment = 'live' | 'test';

const PREFIX_BY_ENV: Record<NovaKeyEnvironment, string> = {
  live: 'nova_pk_live_',
  test: 'nova_pk_test_',
};

const NOVA_KEY_REGEX = /^nova_pk_(live|test)_[A-Za-z0-9_-]{32,128}$/;

export interface GeneratedNovaProjectKey {
  plaintext: string;
  keyPrefix: string;
  keyLast4: string;
  keyHash: string;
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
