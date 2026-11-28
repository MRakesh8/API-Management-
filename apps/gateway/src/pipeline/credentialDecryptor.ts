import { decryptCredentialSecret, type KekKeyring } from '@nova/security';
import type { SelectedCredential } from './credentialSelector.js';
import { GatewayError } from './errors.js';

export async function withDecryptedCredential<T>(
  credential: SelectedCredential,
  projectId: string,
  keyring: KekKeyring,
  fn: (plainSecret: string) => Promise<T>,
): Promise<T> {
  let plainKey: string | null = null;
  try {
    try {
      plainKey = decryptCredentialSecret({
        encryptedSecret: credential.encryptedSecret,
        wrappedDek: credential.wrappedDek,
        keyVersion: credential.keyVersion,
        projectId,
        credentialId: credential.credentialId,
        providerSlug: credential.providerSlug,
        keyring,
      });
    } catch {
      throw new GatewayError(
        500,
        'CREDENTIAL_DECRYPTION_FAILED',
        'Failed to securely decrypt the selected provider credential.',
      );
    }

    return await fn(plainKey);
  } finally {
    plainKey = null;
  }
}
