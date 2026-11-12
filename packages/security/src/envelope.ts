import crypto from 'node:crypto';
import { openAes256Gcm, sealAes256Gcm } from './crypto.js';

export interface KekKeyring {
  currentVersion: number;
  keys: Map<number, string>;
}

export function buildKekKeyring(
  primarySecret: string,
  versionedSecrets: Record<number, string> = {},
  currentVersion = 1,
): KekKeyring {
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

export function buildSecretAad(projectId: string, credentialId: string, providerSlug: string): string {
  return `nova:cred:v1:${projectId}:${credentialId}:${providerSlug}`;
}

export function buildDekAad(
  projectId: string,
  credentialId: string,
  providerSlug: string,
  keyVersion: number,
): string {
  return `nova:dek:v1:${projectId}:${credentialId}:${providerSlug}:v${keyVersion}`;
}

export interface EncryptCredentialInput {
  plaintext: string;
  projectId: string;
  credentialId: string;
  providerSlug: string;
  keyring: KekKeyring;
}

export interface EncryptedCredentialOutput {
  encryptedSecret: string;
  wrappedDek: string;
  keyVersion: number;
}

export function encryptCredentialSecret(input: EncryptCredentialInput): EncryptedCredentialOutput {
  const { plaintext, projectId, credentialId, providerSlug, keyring } = input;
  const currentKek = keyring.keys.get(keyring.currentVersion);
  if (!currentKek) {
    throw new Error(`Master KEK version ${keyring.currentVersion} not found in keyring.`);
  }

  // 1. Generate fresh 256-bit random Data Encryption Key (DEK)
  const dekHex = crypto.randomBytes(32).toString('hex');

  // 2. Encrypt plaintext provider key with DEK and bound Secret AAD
  const secretAad = buildSecretAad(projectId, credentialId, providerSlug);
  const encryptedSecret = sealAes256Gcm(plaintext, dekHex, secretAad);

  // 3. Wrap DEK with Master KEK and bound DEK AAD
  const dekAad = buildDekAad(projectId, credentialId, providerSlug, keyring.currentVersion);
  const wrappedDek = sealAes256Gcm(dekHex, currentKek, dekAad);

  return {
    encryptedSecret,
    wrappedDek,
    keyVersion: keyring.currentVersion,
  };
}

export interface DecryptCredentialInput {
  encryptedSecret: string;
  wrappedDek: string;
  keyVersion: number;
  projectId: string;
  credentialId: string;
  providerSlug: string;
  keyring: KekKeyring;
}

export function decryptCredentialSecret(input: DecryptCredentialInput): string {
  const { encryptedSecret, wrappedDek, keyVersion, projectId, credentialId, providerSlug, keyring } = input;
  const kek = keyring.keys.get(keyVersion);
  if (!kek) {
    throw new Error(`Master KEK version ${keyVersion} not configured in keyring.`);
  }

  // 1. Unwrap DEK using Master KEK and bound DEK AAD
  const dekAad = buildDekAad(projectId, credentialId, providerSlug, keyVersion);
  const dekHex = openAes256Gcm(wrappedDek, kek, dekAad);

  // 2. Decrypt secret payload using unwrapped DEK and bound Secret AAD
  const secretAad = buildSecretAad(projectId, credentialId, providerSlug);
  return openAes256Gcm(encryptedSecret, dekHex, secretAad);
}
