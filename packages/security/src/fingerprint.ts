import { hmacSha256Hex } from './crypto.js';

export interface CredentialFingerprintKeyring {
  currentVersion: number;
  keys: Map<number, string>;
}

export function buildFingerprintKeyring(
  primarySecret: string,
  versionedSecrets: Record<number, string> = {},
  currentVersion = 1,
): CredentialFingerprintKeyring {
  const keys = new Map<number, string>();
  keys.set(currentVersion, primarySecret);
  for (const [v, sec] of Object.entries(versionedSecrets)) {
    const num = Number(v);
    if (!Number.isNaN(num) && sec) {
      keys.set(num, sec);
    }
  }
  return { currentVersion, keys };
}

/**
 * Computes an HMAC-SHA256 fingerprint for a provider secret bound to project and provider.
 */
export function computeCredentialFingerprint(
  secretKeyMaterial: string,
  projectId: string,
  providerSlug: string,
  apiKey: string,
): string {
  const normalizedKey = apiKey.trim();
  const payload = `fp:v1:${projectId}:${providerSlug}:${normalizedKey}`;
  return hmacSha256Hex(secretKeyMaterial, payload);
}

export interface VersionedFingerprint {
  version: number;
  fingerprint: string;
}

/**
 * Computes fingerprints for all active keyring versions to support multi-version duplicate detection.
 */
export function computeAllCredentialFingerprints(
  keyring: CredentialFingerprintKeyring,
  projectId: string,
  providerSlug: string,
  apiKey: string,
): VersionedFingerprint[] {
  const results: VersionedFingerprint[] = [];
  for (const [version, secretKeyMaterial] of keyring.keys.entries()) {
    const fingerprint = computeCredentialFingerprint(
      secretKeyMaterial,
      projectId,
      providerSlug,
      apiKey,
    );
    results.push({ version, fingerprint });
  }
  return results;
}

/**
 * Produces a safe display mask for provider API keys (e.g., "AIzaSy...w3x4" or "sk-proj...a1b2").
 * Plaintext secrets are never stored or displayed in the UI after initial submission.
 */
export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length <= 8) {
    return '****';
  }
  if (trimmed.length <= 16) {
    return `${trimmed.slice(0, 3)}...${trimmed.slice(-3)}`;
  }
  const prefixLen = trimmed.startsWith('AIza') ? 6 : 7;
  const prefix = trimmed.slice(0, prefixLen);
  const suffix = trimmed.slice(-4);
  return `${prefix}...${suffix}`;
}
