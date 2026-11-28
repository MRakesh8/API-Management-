import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  createPlaygroundToken,
  generateNovaProjectApiKey,
  generateOAuthToken,
  generatePkcePair,
  generateSessionCredentials,
  isValidNovaProjectApiKeyFormat,
  openAes256Gcm,
  sealAes256Gcm,
  sealOAuthTxCookie,
  unsealOAuthTxCookie,
  validateSafeReturnTo,
  verifyCsrfToken,
  verifyGoogleIdToken,
  verifyNovaProjectApiKey,
  verifyPlaygroundToken,
} from '@nova/security';

const TEST_SECRET = 'test-secret-material-at-least-32-characters-long';
const TEST_PEPPER = 'test-api-key-pepper-at-least-32-characters-long';

describe('Security Primitives & OIDC Validation', () => {
  it('seals and opens AES-256-GCM payloads and detects tampering or AAD mismatch', () => {
    const sealed = sealAes256Gcm('super-sensitive-secret', TEST_SECRET, 'cred-aad');
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(openAes256Gcm(sealed, TEST_SECRET, 'cred-aad')).toBe('super-sensitive-secret');

    expect(() => openAes256Gcm(sealed, TEST_SECRET, 'wrong-aad')).toThrow();
    const corrupted = `${sealed.slice(0, -2)}aa`;
    expect(() => openAes256Gcm(corrupted, TEST_SECRET, 'cred-aad')).toThrow();
  });

  it('generates unique NOVA Project API Keys and verifies HMAC hashes securely', () => {
    const k1 = generateNovaProjectApiKey(TEST_PEPPER, 'live');
    const k2 = generateNovaProjectApiKey(TEST_PEPPER, 'live');

    expect(k1.plaintext).not.toBe(k2.plaintext);
    expect(k1.plaintext.startsWith('nova_pk_live_')).toBe(true);
    expect(isValidNovaProjectApiKeyFormat(k1.plaintext)).toBe(true);
    expect(verifyNovaProjectApiKey(k1.plaintext, k1.keyHash, TEST_PEPPER)).toBe(true);
    expect(verifyNovaProjectApiKey(k2.plaintext, k1.keyHash, TEST_PEPPER)).toBe(false);
    expect(verifyNovaProjectApiKey(k1.plaintext, k1.keyHash, `${TEST_PEPPER}-other`)).toBe(false);
  });

  it('generates and verifies playground tokens without exposing plaintext keys', () => {
    const testProjectId = '11111111-2222-3333-4444-555555555555';
    const testKeyId = '66666666-7777-8888-9999-000000000000';
    const token = createPlaygroundToken(
      { projectId: testProjectId, keyId: testKeyId },
      TEST_PEPPER,
    );

    expect(token.startsWith('nova_pk_live_pg_')).toBe(true);
    expect(isValidNovaProjectApiKeyFormat(token)).toBe(true);

    const verified = verifyPlaygroundToken(token, TEST_PEPPER);
    expect(verified).not.toBeNull();
    expect(verified?.projectId).toBe(testProjectId);
    expect(verified?.keyId).toBe(testKeyId);

    // Tampered token fails
    const tampered = token.slice(0, -4) + 'abcd';
    expect(verifyPlaygroundToken(tampered, TEST_PEPPER)).toBeNull();

    // Wrong pepper fails
    expect(verifyPlaygroundToken(token, `${TEST_PEPPER}-wrong`)).toBeNull();
  });

  it('validates session CSRF tokens via constant-time hash comparison', () => {
    const creds = generateSessionCredentials(TEST_SECRET);
    expect(verifyCsrfToken(creds.csrfToken, creds.csrfSecretHash, TEST_SECRET)).toBe(true);
    expect(verifyCsrfToken('invalid-csrf-token-value', creds.csrfSecretHash, TEST_SECRET)).toBe(
      false,
    );
  });

  it('prevents open-redirect attacks in validateSafeReturnTo', () => {
    expect(validateSafeReturnTo('/projects?action=create')).toBe('/projects?action=create');
    expect(validateSafeReturnTo('/explore')).toBe('/explore');
    expect(validateSafeReturnTo('https://evil.example/steal')).toBe('/projects');
    expect(validateSafeReturnTo('//evil.example/steal')).toBe('/projects');
    expect(validateSafeReturnTo('/\\evil.example')).toBe('/projects');
    expect(validateSafeReturnTo('javascript:alert(1)')).toBe('/projects');
    expect(validateSafeReturnTo('/projects\nLocation: https://evil.com')).toBe('/projects');
  });

  it('seals, unseals, and expires OAuth transaction cookies cleanly', () => {
    const pkce = generatePkcePair();
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(40);
    expect(pkce.codeChallenge.length).toBeGreaterThanOrEqual(40);

    const sealed = sealOAuthTxCookie(
      {
        state: 'state-123',
        nonce: 'nonce-456',
        codeVerifier: pkce.codeVerifier,
        returnTo: '/projects?action=create',
        createdAt: Date.now(),
      },
      TEST_SECRET,
    );

    const unsealed = unsealOAuthTxCookie(sealed, TEST_SECRET);
    expect(unsealed.state).toBe('state-123');
    expect(unsealed.returnTo).toBe('/projects?action=create');

    const expired = sealOAuthTxCookie(
      {
        state: 's',
        nonce: 'n',
        codeVerifier: pkce.codeVerifier,
        returnTo: '/projects',
        createdAt: Date.now() - 20 * 60 * 1000,
      },
      TEST_SECRET,
    );
    expect(() => unsealOAuthTxCookie(expired, TEST_SECRET, 10 * 60 * 1000)).toThrow(
      'OAuth transaction expired',
    );
  });

  it('cryptographically verifies Google OIDC ID Tokens and enforces issuer, audience, nonce, expiry, and email_verified', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-google-key-1';
    jwk.alg = 'RS256';
    const localJwks = createLocalJWKSet({ keys: [jwk] });

    const clientId = 'test-client.apps.googleusercontent.com';
    const nonce = generateOAuthToken(16);

    const validJwt = await new SignJWT({
      sub: 'google-sub-999',
      email: 'Alice@Example.com',
      email_verified: true,
      name: 'Alice Builder',
      picture: 'https://example.com/a.png',
      nonce,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-google-key-1' })
      .setIssuer('https://accounts.google.com')
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);

    const identity = await verifyGoogleIdToken(validJwt, {
      clientId,
      expectedNonce: nonce,
      getKey: localJwks,
    });
    expect(identity).toEqual({
      sub: 'google-sub-999',
      email: 'alice@example.com',
      emailVerified: true,
      displayName: 'Alice Builder',
      avatarUrl: 'https://example.com/a.png',
    });

    // Wrong nonce
    await expect(
      verifyGoogleIdToken(validJwt, {
        clientId,
        expectedNonce: 'wrong-nonce',
        getKey: localJwks,
      }),
    ).rejects.toThrow('nonce mismatch');

    // Wrong audience
    await expect(
      verifyGoogleIdToken(validJwt, {
        clientId: 'other-client.apps.googleusercontent.com',
        expectedNonce: nonce,
        getKey: localJwks,
      }),
    ).rejects.toThrow();

    // Unverified email rejected
    const unverifiedJwt = await new SignJWT({
      sub: 'google-sub-999',
      email: 'alice@example.com',
      email_verified: false,
      nonce,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-google-key-1' })
      .setIssuer('https://accounts.google.com')
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);

    await expect(
      verifyGoogleIdToken(unverifiedJwt, {
        clientId,
        expectedNonce: nonce,
        getKey: localJwks,
      }),
    ).rejects.toThrow('verified');

    // Wrong issuer rejected
    const wrongIssuerJwt = await new SignJWT({
      sub: 'google-sub-999',
      email: 'alice@example.com',
      email_verified: true,
      nonce,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-google-key-1' })
      .setIssuer('https://evil-idp.example')
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);

    await expect(
      verifyGoogleIdToken(wrongIssuerJwt, {
        clientId,
        expectedNonce: nonce,
        getKey: localJwks,
      }),
    ).rejects.toThrow();

    // Expired token rejected
    const expiredJwt = await new SignJWT({
      sub: 'google-sub-999',
      email: 'alice@example.com',
      email_verified: true,
      nonce,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-google-key-1' })
      .setIssuer('https://accounts.google.com')
      .setAudience(clientId)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(privateKey);

    await expect(
      verifyGoogleIdToken(expiredJwt, {
        clientId,
        expectedNonce: nonce,
        getKey: localJwks,
      }),
    ).rejects.toThrow();

    // Forged signature from a different RSA private key rejected
    const attackerKp = await generateKeyPair('RS256');
    const forgedJwt = await new SignJWT({
      sub: 'google-sub-999',
      email: 'alice@example.com',
      email_verified: true,
      nonce,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-google-key-1' })
      .setIssuer('https://accounts.google.com')
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(attackerKp.privateKey);

    await expect(
      verifyGoogleIdToken(forgedJwt, {
        clientId,
        expectedNonce: nonce,
        getKey: localJwks,
      }),
    ).rejects.toThrow();
  });
});
