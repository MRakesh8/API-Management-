import crypto from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { openAes256Gcm, sealAes256Gcm } from './crypto.js';

const GOOGLE_JWKS_URL = new URL('https://www.googleapis.com/oauth2/v3/certs');
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

let cachedGoogleJwks: JWTVerifyGetKey | undefined;

function getDefaultGoogleJwks(): JWTVerifyGetKey {
  if (!cachedGoogleJwks) {
    cachedGoogleJwks = createRemoteJWKSet(GOOGLE_JWKS_URL);
  }
  return cachedGoogleJwks;
}

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
}

export function generatePkcePair(): PkcePair {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function generateOAuthToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

/**
 * Validates that returnTo is a strictly safe same-origin relative path,
 * preventing open-redirect attacks across OAuth callbacks.
 */
export function validateSafeReturnTo(raw: unknown, fallback = '/projects'): string {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) {
    return fallback;
  }
  // Reject backslashes, control characters, protocol-relative URLs, or full URLs
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/\\') ||
    trimmed.includes('\\') ||
    // eslint-disable-next-line no-control-regex
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, 'https://nova.invalid');
    if (parsed.origin !== 'https://nova.invalid') {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export interface OAuthTransactionPayload {
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  createdAt: number;
}

export function sealOAuthTxCookie(payload: OAuthTransactionPayload, secret: string): string {
  return sealAes256Gcm(JSON.stringify(payload), secret, 'nova_oauth_tx_v1');
}

export function unsealOAuthTxCookie(
  sealed: string,
  secret: string,
  maxAgeMs = 10 * 60 * 1000,
): OAuthTransactionPayload {
  const raw = openAes256Gcm(sealed, secret, 'nova_oauth_tx_v1');
  const parsed = JSON.parse(raw) as Partial<OAuthTransactionPayload>;

  if (
    typeof parsed.state !== 'string' ||
    typeof parsed.nonce !== 'string' ||
    typeof parsed.codeVerifier !== 'string' ||
    typeof parsed.returnTo !== 'string' ||
    typeof parsed.createdAt !== 'number'
  ) {
    throw new Error('Invalid OAuth transaction payload.');
  }

  if (Date.now() - parsed.createdAt > maxAgeMs || parsed.createdAt > Date.now() + 60_000) {
    throw new Error('OAuth transaction expired.');
  }

  return {
    state: parsed.state,
    nonce: parsed.nonce,
    codeVerifier: parsed.codeVerifier,
    returnTo: validateSafeReturnTo(parsed.returnTo),
    createdAt: parsed.createdAt,
  };
}

export interface VerifyGoogleIdTokenOptions {
  clientId: string;
  expectedNonce: string;
  getKey?: JWTVerifyGetKey;
}

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: true;
  displayName: string;
  avatarUrl: string | null;
}

/**
 * Cryptographically verifies a Google OIDC ID Token using JWKS signature verification
 * and validates issuer, audience, expiry, nonce, and verified email claims.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  options: VerifyGoogleIdTokenOptions,
): Promise<VerifiedGoogleIdentity> {
  const getKey = options.getKey ?? getDefaultGoogleJwks();

  const { payload } = await jwtVerify(idToken, getKey, {
    issuer: GOOGLE_ISSUERS,
    audience: options.clientId,
  });

  if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new Error('Google ID token missing valid sub claim.');
  }
  if (payload['nonce'] !== options.expectedNonce) {
    throw new Error('Google ID token nonce mismatch.');
  }
  if (payload['email_verified'] !== true) {
    throw new Error('Google account email must be verified.');
  }
  if (typeof payload['email'] !== 'string' || payload['email'].length === 0) {
    throw new Error('Google ID token missing email claim.');
  }

  const rawName = payload['name'];
  const displayName =
    typeof rawName === 'string' && rawName.trim().length > 0
      ? rawName.trim()
      : payload['email'].split('@')[0] ?? 'NOVA Developer';
  const avatarUrl = typeof payload['picture'] === 'string' ? payload['picture'] : null;

  return {
    sub: payload.sub,
    email: payload['email'].toLowerCase(),
    emailVerified: true,
    displayName,
    avatarUrl,
  };
}
