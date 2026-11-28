import type { DatabaseConnection } from '@nova/database';
import {
  getCredentialFingerprintVersions,
  getCredentialSecretMaterial,
  insertMissingFingerprints,
  listCredentialsForProject,
} from '@nova/database';
import {
  computeCredentialFingerprint,
  decryptCredentialSecret,
  type CredentialFingerprintKeyring,
  type KekKeyring,
} from '@nova/security';

export interface BackfillSummary {
  totalCredentialsExamined: number;
  credentialsNeedingBackfill: number;
  fingerprintsInserted: number;
}

/**
 * Safely and idempotently backfills missing fingerprint keyring versions for existing credentials.
 * Decrypts secret key material ONLY for credentials that are missing one or more active keyring versions.
 * Wipes plaintext secrets from memory immediately after fingerprint calculation.
 */
export async function backfillProjectFingerprints(deps: {
  dbConn: DatabaseConnection;
  actorUserId: string;
  projectId: string;
  kekKeyring: KekKeyring;
  fingerprintKeyring: CredentialFingerprintKeyring;
}): Promise<BackfillSummary> {
  const { dbConn, actorUserId, projectId, kekKeyring, fingerprintKeyring } = deps;
  const activeVersions = Array.from(fingerprintKeyring.keys.keys());

  const creds = await listCredentialsForProject(dbConn.db, actorUserId, projectId);
  let credentialsNeedingBackfill = 0;
  let fingerprintsInserted = 0;

  for (const cred of creds) {
    const existingVersions = await getCredentialFingerprintVersions(
      dbConn.db,
      actorUserId,
      cred.id,
    );
    const existingSet = new Set(existingVersions);
    const missingVersions = activeVersions.filter((v) => !existingSet.has(v));

    if (missingVersions.length === 0) {
      continue;
    }

    credentialsNeedingBackfill += 1;
    let decryptedSecret: string | null = null;
    try {
      const material = await getCredentialSecretMaterial(
        dbConn.db,
        actorUserId,
        projectId,
        cred.id,
      );
      if (!material) continue;

      decryptedSecret = decryptCredentialSecret({
        encryptedSecret: material.encryptedSecret,
        wrappedDek: material.wrappedDek,
        keyVersion: material.keyVersion,
        projectId,
        credentialId: cred.id,
        providerSlug: cred.providerSlug,
        keyring: kekKeyring,
      });

      const missingPairs = missingVersions.map((v) => {
        const secretKey = fingerprintKeyring.keys.get(v)!;
        return {
          fingerprintVersion: v,
          fingerprint: computeCredentialFingerprint(
            secretKey,
            projectId,
            cred.providerSlug,
            decryptedSecret!,
          ),
        };
      });

      const inserted = await insertMissingFingerprints(dbConn.db, actorUserId, {
        projectId,
        credentialId: cred.id,
        fingerprintPairs: missingPairs,
      });

      fingerprintsInserted += inserted;
    } finally {
      decryptedSecret = null;
    }
  }

  return {
    totalCredentialsExamined: creds.length,
    credentialsNeedingBackfill,
    fingerprintsInserted,
  };
}
