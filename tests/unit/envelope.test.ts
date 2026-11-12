import { describe, expect, it } from 'vitest';
import {
  buildKekKeyring,
  decryptCredentialSecret,
  encryptCredentialSecret,
  maskApiKey,
  sanitizeProviderErrorMessage,
} from '@nova/security';

const KEK_V1 = 'test-master-kek-version-1-at-least-32-chars-long';
const KEK_V2 = 'test-master-kek-version-2-at-least-32-chars-long';

describe('Envelope Encryption (AES-256-GCM with Bound AAD)', () => {
  const keyring = buildKekKeyring(KEK_V1);
  const projectId = '00000000-0000-0000-0000-000000000001';
  const credentialId = '11111111-1111-1111-1111-111111111111';
  const providerSlug = 'gemini';
  const plaintext = 'AIzaSyTestApiKey1234567890abcdefghijklm';

  it('performs full roundtrip encryption and decryption with bound AAD', () => {
    const encrypted = encryptCredentialSecret({
      plaintext,
      projectId,
      credentialId,
      providerSlug,
      keyring,
    });

    expect(encrypted.keyVersion).toBe(1);
    expect(encrypted.encryptedSecret.startsWith('v1.')).toBe(true);
    expect(encrypted.wrappedDek.startsWith('v1.')).toBe(true);
    expect(encrypted.encryptedSecret).not.toContain(plaintext);

    const decrypted = decryptCredentialSecret({
      encryptedSecret: encrypted.encryptedSecret,
      wrappedDek: encrypted.wrappedDek,
      keyVersion: encrypted.keyVersion,
      projectId,
      credentialId,
      providerSlug,
      keyring,
    });

    expect(decrypted).toBe(plaintext);
  });

  it('rejects decryption when projectId is tampered', () => {
    const encrypted = encryptCredentialSecret({
      plaintext,
      projectId,
      credentialId,
      providerSlug,
      keyring,
    });

    expect(() =>
      decryptCredentialSecret({
        encryptedSecret: encrypted.encryptedSecret,
        wrappedDek: encrypted.wrappedDek,
        keyVersion: encrypted.keyVersion,
        projectId: '00000000-0000-0000-0000-000000000002', // tampered
        credentialId,
        providerSlug,
        keyring,
      }),
    ).toThrow();
  });

  it('rejects decryption when credentialId is tampered', () => {
    const encrypted = encryptCredentialSecret({
      plaintext,
      projectId,
      credentialId,
      providerSlug,
      keyring,
    });

    expect(() =>
      decryptCredentialSecret({
        encryptedSecret: encrypted.encryptedSecret,
        wrappedDek: encrypted.wrappedDek,
        keyVersion: encrypted.keyVersion,
        projectId,
        credentialId: '22222222-2222-2222-2222-222222222222', // tampered
        providerSlug,
        keyring,
      }),
    ).toThrow();
  });

  it('rejects decryption when providerSlug is tampered', () => {
    const encrypted = encryptCredentialSecret({
      plaintext,
      projectId,
      credentialId,
      providerSlug,
      keyring,
    });

    expect(() =>
      decryptCredentialSecret({
        encryptedSecret: encrypted.encryptedSecret,
        wrappedDek: encrypted.wrappedDek,
        keyVersion: encrypted.keyVersion,
        projectId,
        credentialId,
        providerSlug: 'openai', // tampered
        keyring,
      }),
    ).toThrow();
  });

  it('rejects decryption when ciphertext payload is corrupted', () => {
    const encrypted = encryptCredentialSecret({
      plaintext,
      projectId,
      credentialId,
      providerSlug,
      keyring,
    });

    const corruptedCt = `${encrypted.encryptedSecret.slice(0, -4)}ffff`;
    expect(() =>
      decryptCredentialSecret({
        encryptedSecret: corruptedCt,
        wrappedDek: encrypted.wrappedDek,
        keyVersion: encrypted.keyVersion,
        projectId,
        credentialId,
        providerSlug,
        keyring,
      }),
    ).toThrow();
  });

  it('rejects decryption when wrappedDek is corrupted', () => {
    const encrypted = encryptCredentialSecret({
      plaintext,
      projectId,
      credentialId,
      providerSlug,
      keyring,
    });

    const corruptedDek = `${encrypted.wrappedDek.slice(0, -4)}ffff`;
    expect(() =>
      decryptCredentialSecret({
        encryptedSecret: encrypted.encryptedSecret,
        wrappedDek: corruptedDek,
        keyVersion: encrypted.keyVersion,
        projectId,
        credentialId,
        providerSlug,
        keyring,
      }),
    ).toThrow();
  });

  it('fails cross-row copy attacks within the SAME project and SAME provider due to credentialId AAD binding', () => {
    const cred1Id = '11111111-1111-1111-1111-111111111111';
    const cred2Id = '22222222-2222-2222-2222-222222222222';

    const cred1Encrypted = encryptCredentialSecret({
      plaintext: 'secret-key-1',
      projectId,
      credentialId: cred1Id,
      providerSlug,
      keyring,
    });

    // Attacker tries to copy cred1's ciphertexts into cred2's row in database
    expect(() =>
      decryptCredentialSecret({
        encryptedSecret: cred1Encrypted.encryptedSecret,
        wrappedDek: cred1Encrypted.wrappedDek,
        keyVersion: cred1Encrypted.keyVersion,
        projectId,
        credentialId: cred2Id, // copied into row 2
        providerSlug,
        keyring,
      }),
    ).toThrow();
  });

  it('supports KEK keyring rotation: decrypts older v1 secrets while using v2 for new encryptions', () => {
    const v1Keyring = buildKekKeyring(KEK_V1, {}, 1);
    const v1Encrypted = encryptCredentialSecret({
      plaintext,
      projectId,
      credentialId,
      providerSlug,
      keyring: v1Keyring,
    });
    expect(v1Encrypted.keyVersion).toBe(1);

    // Now configure v2 as current, keeping v1 in keyring
    const v2Keyring = buildKekKeyring(KEK_V2, { 1: KEK_V1 }, 2);

    // Old secret still decrypts with rotated keyring
    const decryptedOld = decryptCredentialSecret({
      encryptedSecret: v1Encrypted.encryptedSecret,
      wrappedDek: v1Encrypted.wrappedDek,
      keyVersion: v1Encrypted.keyVersion,
      projectId,
      credentialId,
      providerSlug,
      keyring: v2Keyring,
    });
    expect(decryptedOld).toBe(plaintext);

    // New encryption uses v2
    const v2Encrypted = encryptCredentialSecret({
      plaintext: 'fresh-key-after-rotation',
      projectId,
      credentialId,
      providerSlug,
      keyring: v2Keyring,
    });
    expect(v2Encrypted.keyVersion).toBe(2);

    const decryptedNew = decryptCredentialSecret({
      encryptedSecret: v2Encrypted.encryptedSecret,
      wrappedDek: v2Encrypted.wrappedDek,
      keyVersion: v2Encrypted.keyVersion,
      projectId,
      credentialId,
      providerSlug,
      keyring: v2Keyring,
    });
    expect(decryptedNew).toBe('fresh-key-after-rotation');
  });

  it('masks API keys safely', () => {
    expect(maskApiKey('AIzaSyD1234567890abcdef1234567890abcdef')).toBe('AIzaSy...cdef');
    expect(maskApiKey('sk-proj-1234567890abcdef1234567890abcdef')).toBe('sk-proj...cdef');
    expect(maskApiKey('short')).toBe('****');
  });

  it('sanitizes provider error messages and strips credentials', () => {
    const raw = 'Invalid request to endpoint with key AIzaSyD1234567890abcdef1234567890abcdef and sk-1234567890abcdef1234567890';
    const sanitized = sanitizeProviderErrorMessage(raw);
    expect(sanitized).not.toContain('AIzaSy');
    expect(sanitized).not.toContain('sk-');
    expect(sanitized).toContain('[REDACTED_SECRET]');
  });
});
