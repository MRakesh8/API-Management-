import crypto from 'node:crypto';
import { constantTimeEqualHex, hmacSha256Hex, sha256Hex } from './crypto.js';

export interface GeneratedSessionCredentials {
  sessionToken: string;
  sessionTokenHash: string;
  csrfToken: string;
  csrfSecretHash: string;
}

export function generateSessionCredentials(sessionSecret: string): GeneratedSessionCredentials {
  if (sessionSecret.length < 32) {
    throw new Error('Session secret must be at least 32 characters.');
  }
  const sessionToken = crypto.randomBytes(32).toString('base64url');
  const csrfToken = crypto.randomBytes(32).toString('base64url');
  return {
    sessionToken,
    sessionTokenHash: hashSessionToken(sessionToken, sessionSecret),
    csrfToken,
    csrfSecretHash: hashCsrfToken(csrfToken, sessionSecret),
  };
}

export function hashSessionToken(sessionToken: string, sessionSecret: string): string {
  return hmacSha256Hex(sessionSecret, `sid:${sessionToken}`);
}

export function hashCsrfToken(csrfToken: string, sessionSecret: string): string {
  return hmacSha256Hex(sessionSecret, `csrf:${csrfToken}`);
}

export function verifyCsrfToken(
  providedToken: string | undefined,
  expectedHash: string,
  sessionSecret: string,
): boolean {
  if (!providedToken || providedToken.length < 16) {
    return false;
  }
  const candidateHash = hashCsrfToken(providedToken, sessionSecret);
  return constantTimeEqualHex(candidateHash, expectedHash);
}

export function hashIpPrefix(ip: string | undefined): string | null {
  if (!ip) return null;
  const normalized = ip.trim();
  if (!normalized) return null;
  return sha256Hex(`ip:${normalized}`).slice(0, 24);
}

export function hashUserAgent(userAgent: string | undefined): string | null {
  if (!userAgent) return null;
  const normalized = userAgent.trim();
  if (!normalized) return null;
  return sha256Hex(`ua:${normalized}`).slice(0, 24);
}
