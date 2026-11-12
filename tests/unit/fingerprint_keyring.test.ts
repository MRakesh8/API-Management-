import { describe, expect, it } from 'vitest';
import {
  buildFingerprintKeyring,
  computeAllCredentialFingerprints,
  computeCredentialFingerprint,
} from '@nova/security';

const FP_SECRET_V1 = 'fingerprint-secret-version-1-at-least-32-chars-long';
const FP_SECRET_V2 = 'fingerprint-secret-version-2-at-least-32-chars-long';

describe('Credential Fingerprinting & Multi-Version Rotation Keyring', () => {
  const projectId1 = '00000000-0000-0000-0000-000000000001';
  const projectId2 = '00000000-0000-0000-0000-000000000002';
  const providerSlug1 = 'gemini';
  const providerSlug2 = 'openai';
  const apiKey = 'AIzaSyD-TestKey1234567890abcdefghijklmn';

  it('computes deterministic HMAC fingerprints bound to project and provider', () => {
    const fp1 = computeCredentialFingerprint(FP_SECRET_V1, projectId1, providerSlug1, apiKey);
    const fp2 = computeCredentialFingerprint(FP_SECRET_V1, projectId1, providerSlug1, apiKey);
    expect(fp1).toBe(fp2);
    expect(fp1).toHaveLength(64); // 256-bit hex
  });

  it('produces distinct fingerprints across different projects for the identical provider key', () => {
    const fpP1 = computeCredentialFingerprint(FP_SECRET_V1, projectId1, providerSlug1, apiKey);
    const fpP2 = computeCredentialFingerprint(FP_SECRET_V1, projectId2, providerSlug1, apiKey);
    expect(fpP1).not.toBe(fpP2);
  });

  it('produces distinct fingerprints across different providers for the identical key', () => {
    const fpGemini = computeCredentialFingerprint(FP_SECRET_V1, projectId1, providerSlug1, apiKey);
    const fpOpenAi = computeCredentialFingerprint(FP_SECRET_V1, projectId1, providerSlug2, apiKey);
    expect(fpGemini).not.toBe(fpOpenAi);
  });

  it('trims whitespace to prevent duplicate check evasion', () => {
    const fpNormal = computeCredentialFingerprint(FP_SECRET_V1, projectId1, providerSlug1, apiKey);
    const fpSpaced = computeCredentialFingerprint(
      FP_SECRET_V1,
      projectId1,
      providerSlug1,
      `  ${apiKey}\n`,
    );
    expect(fpNormal).toBe(fpSpaced);
  });

  it('computes fingerprints for ALL configured keyring versions simultaneously', () => {
    const keyring = buildFingerprintKeyring(FP_SECRET_V2, { 1: FP_SECRET_V1 }, 2);
    expect(keyring.currentVersion).toBe(2);

    const versioned = computeAllCredentialFingerprints(keyring, projectId1, providerSlug1, apiKey);
    expect(versioned).toHaveLength(2);

    const v1Entry = versioned.find((entry) => entry.version === 1);
    const v2Entry = versioned.find((entry) => entry.version === 2);

    expect(v1Entry).toBeDefined();
    expect(v2Entry).toBeDefined();
    expect(v1Entry!.fingerprint).not.toBe(v2Entry!.fingerprint);

    // Verify v1Entry matches single v1 computation
    const directV1 = computeCredentialFingerprint(FP_SECRET_V1, projectId1, providerSlug1, apiKey);
    expect(v1Entry!.fingerprint).toBe(directV1);

    // Verify v2Entry matches single v2 computation
    const directV2 = computeCredentialFingerprint(FP_SECRET_V2, projectId1, providerSlug1, apiKey);
    expect(v2Entry!.fingerprint).toBe(directV2);
  });
});
