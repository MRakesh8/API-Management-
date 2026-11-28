import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyValidationCas,
  createCredential,
  createPgliteTestDatabase,
  createProjectForOwner,
  deleteCredential,
  extractRows,
  getCredentialById,
  getCredentialFingerprintVersions,
  providers,
  rotateCredential,
  updateCredentialMetadata,
  upsertGoogleUserAndCreateSession,
  ConcurrentModificationError,
  DuplicateCredentialError,
  type DatabaseConnection,
} from '@nova/database';
import {
  buildFingerprintKeyring,
  buildKekKeyring,
  computeAllCredentialFingerprints,
  encryptCredentialSecret,
  maskApiKey,
  type CredentialFingerprintKeyring,
  type KekKeyring,
} from '@nova/security';
import { backfillProjectFingerprints } from '../../apps/control-plane/src/fingerprintBackfill.js';

const MASTER_KEK = 'test-master-kek-min-32-bytes-long-padding!!';
const FP_SECRET_V1 = 'test-fingerprint-secret-v1-32-bytes-long!!';
const FP_SECRET_V2 = 'test-fingerprint-secret-v2-32-bytes-long!!';

describe('Provider Credentials Validation CAS & Concurrency Suite', () => {
  let dbConn: DatabaseConnection;
  let kekKeyring: KekKeyring;
  let fpKeyringV1: CredentialFingerprintKeyring;
  let fpKeyringMulti: CredentialFingerprintKeyring;
  let testUserId: string;
  let testProjectId: string;
  let geminiProviderId: string;
  const geminiProviderSlug = 'gemini';

  beforeAll(async () => {
    dbConn = await createPgliteTestDatabase();

    kekKeyring = buildKekKeyring(MASTER_KEK, {}, 1);
    fpKeyringV1 = buildFingerprintKeyring(FP_SECRET_V1, {}, 1);
    fpKeyringMulti = buildFingerprintKeyring(FP_SECRET_V1, { 2: FP_SECRET_V2 }, 1);

    // Create test user
    const user = await upsertGoogleUserAndCreateSession(dbConn.db, {
      provider: 'google',
      providerSubject: 'local-dev-cas-user-sub',
      email: 'cas-test@nova.local',
      displayName: 'CAS Concurrency Tester',
      avatarUrl: null,
      sessionTokenHash: crypto.randomBytes(32).toString('hex'),
      csrfSecretHash: crypto.randomBytes(32).toString('hex'),
      userAgentHash: null,
      ipPrefix: null,
      expiresAt: new Date(Date.now() + 3600000),
    });
    testUserId = user.userId;

    // Create test project
    const proj = await createProjectForOwner(dbConn.db, testUserId, {
      name: 'CAS Concurrency Project',
    });
    testProjectId = proj.id;

    // Get gemini provider ID
    const provRows = extractRows<{ id: string; slug: string }>(
      await dbConn.db.select().from(providers),
    );
    const gemini = provRows.find((p) => p.slug === 'gemini');
    if (!gemini) throw new Error('Gemini provider seed missing');
    geminiProviderId = gemini.id;
  });

  afterAll(async () => {
    await dbConn.close().catch(() => undefined);
  });

  function buildCredPayload(apiKey: string, label = 'Test Key', keyring = fpKeyringV1) {
    const credentialId = crypto.randomUUID();
    const fpList = computeAllCredentialFingerprints(
      keyring,
      testProjectId,
      geminiProviderSlug,
      apiKey,
    );
    const fingerprintPairs = fpList.map((f) => ({
      fingerprintVersion: f.version,
      fingerprint: f.fingerprint,
    }));
    const currentFp =
      fingerprintPairs.find((f) => f.fingerprintVersion === keyring.currentVersion) ??
      fingerprintPairs[0]!;
    const encrypted = encryptCredentialSecret({
      plaintext: apiKey,
      projectId: testProjectId,
      credentialId,
      providerSlug: geminiProviderSlug,
      keyring: kekKeyring,
    });

    return {
      credentialId,
      label,
      apiKey,
      encrypted,
      currentFp,
      fingerprintPairs,
    };
  }

  it('Test 1 — Successful validation CAS: updates validationStatus & discoveredModels without altering user status', async () => {
    const rawKey = 'AIzaSyTest1-ValidatingKey-1234567890';
    const payload = buildCredPayload(rawKey, 'CAS Test 1 Key');

    const created = await createCredential(dbConn.db, testUserId, {
      credentialId: payload.credentialId,
      projectId: testProjectId,
      providerId: geminiProviderId,
      label: payload.label,
      keyMask: maskApiKey(rawKey),
      encryptedSecret: payload.encrypted.encryptedSecret,
      wrappedDek: payload.encrypted.wrappedDek,
      keyVersion: payload.encrypted.keyVersion,
      secretVersion: 1,
      secretFingerprint: payload.currentFp.fingerprint,
      fingerprintVersion: payload.currentFp.fingerprintVersion,
      status: 'active',
      validationStatus: 'untested',
      fingerprintPairs: payload.fingerprintPairs,
    });

    expect(created.status).toBe('active');
    expect(created.validationStatus).toBe('untested');
    expect(created.secretVersion).toBe(1);

    // Simulate validation probe completion
    const probeStartedAt = new Date();
    const validatedAt = new Date(Date.now() + 50);

    const casResult = await applyValidationCas(dbConn.db, testUserId, {
      projectId: testProjectId,
      credentialId: created.id,
      expectedSecretVersion: 1,
      expectedFingerprint: payload.currentFp.fingerprint,
      expectedFingerprintVersion: payload.currentFp.fingerprintVersion,
      probeStartedAt,
      validationStatus: 'valid',
      validatedAt,
      validationError: null,
      discoveredModels: ['models/gemini-1.5-flash', 'models/gemini-1.5-pro'],
    });

    expect(casResult.ok).toBe(true);
    if (!casResult.ok) throw new Error('Expected CAS to succeed');

    expect(casResult.credential.validationStatus).toBe('valid');
    expect(casResult.credential.status).toBe('active'); // Status remains untouched
    expect(casResult.credential.discoveredModels).toEqual([
      'models/gemini-1.5-flash',
      'models/gemini-1.5-pro',
    ]);

    // Verify row directly in DB
    const persisted = await getCredentialById(dbConn.db, testUserId, testProjectId, created.id);
    expect(persisted).not.toBeNull();
    expect(persisted!.status).toBe('active');
    expect(persisted!.validationStatus).toBe('valid');
    expect(persisted!.secretVersion).toBe(1);
    expect(persisted!.discoveredModels).toContain('models/gemini-1.5-pro');
  });

  it('Test 2 — Stale validation result: rotated credential safely rejects stale validation and prevents overwriting state', async () => {
    const rawKeyOld = 'AIzaSyTest2-OriginalKey-1234567890';
    const payload = buildCredPayload(rawKeyOld, 'CAS Test 2 Key');

    const created = await createCredential(dbConn.db, testUserId, {
      credentialId: payload.credentialId,
      projectId: testProjectId,
      providerId: geminiProviderId,
      label: payload.label,
      keyMask: maskApiKey(rawKeyOld),
      encryptedSecret: payload.encrypted.encryptedSecret,
      wrappedDek: payload.encrypted.wrappedDek,
      keyVersion: payload.encrypted.keyVersion,
      secretVersion: 1,
      secretFingerprint: payload.currentFp.fingerprint,
      fingerprintVersion: payload.currentFp.fingerprintVersion,
      status: 'active',
      validationStatus: 'untested',
      fingerprintPairs: payload.fingerprintPairs,
    });

    // Capture version 1 details before probe
    const capturedSecretVersion = created.secretVersion; // 1
    const capturedFingerprint = created.secretFingerprint;
    const capturedFpVersion = created.fingerprintVersion;
    const probeStartedAt = new Date();

    // Rotate credential to new key BEFORE validation completes
    const rawKeyNew = 'AIzaSyTest2-RotatedKey-9876543210';
    const newEncrypted = encryptCredentialSecret({
      plaintext: rawKeyNew,
      projectId: testProjectId,
      credentialId: created.id,
      providerSlug: geminiProviderSlug,
      keyring: kekKeyring,
    });
    const newFpList = computeAllCredentialFingerprints(
      fpKeyringV1,
      testProjectId,
      geminiProviderSlug,
      rawKeyNew,
    );
    const newFpPairs = newFpList.map((f) => ({
      fingerprintVersion: f.version,
      fingerprint: f.fingerprint,
    }));
    const newCurrentFp = newFpPairs[0]!;

    const rotated = await rotateCredential(dbConn.db, testUserId, testProjectId, created.id, {
      capturedSecretVersion,
      keyMask: maskApiKey(rawKeyNew),
      encryptedSecret: newEncrypted.encryptedSecret,
      wrappedDek: newEncrypted.wrappedDek,
      keyVersion: newEncrypted.keyVersion,
      secretFingerprint: newCurrentFp.fingerprint,
      fingerprintVersion: newCurrentFp.fingerprintVersion,
      fingerprintPairs: newFpPairs,
      validationStatus: 'untested',
    });

    expect(rotated.secretVersion).toBe(2);

    // Stale probe finishes and attempts to apply against captured secret version 1
    const staleResult = await applyValidationCas(dbConn.db, testUserId, {
      projectId: testProjectId,
      credentialId: created.id,
      expectedSecretVersion: capturedSecretVersion, // 1 (now stale)
      expectedFingerprint: capturedFingerprint,
      expectedFingerprintVersion: capturedFpVersion,
      probeStartedAt,
      validationStatus: 'valid',
      validatedAt: new Date(),
      validationError: null,
      discoveredModels: ['models/gemini-1.5-flash-stale'],
    });

    expect(staleResult.ok).toBe(false);
    if (staleResult.ok) throw new Error('Expected stale CAS to fail');
    expect(staleResult.reason).toBe('stale_conflict');
    expect(staleResult.currentCredential.secretVersion).toBe(2);

    // Confirm newer state in DB was NOT overwritten
    const checkAfter = await getCredentialById(dbConn.db, testUserId, testProjectId, created.id);
    expect(checkAfter!.secretVersion).toBe(2);
    expect(checkAfter!.validationStatus).toBe('untested');
    expect(checkAfter!.discoveredModels).toEqual([]);
  });

  it('Test 3 — Credential deleted during validation: handles missing credential safely without resurrection', async () => {
    const rawKey = 'AIzaSyTest3-DeletedDuringVal-12345';
    const payload = buildCredPayload(rawKey, 'CAS Test 3 Key');

    const created = await createCredential(dbConn.db, testUserId, {
      credentialId: payload.credentialId,
      projectId: testProjectId,
      providerId: geminiProviderId,
      label: payload.label,
      keyMask: maskApiKey(rawKey),
      encryptedSecret: payload.encrypted.encryptedSecret,
      wrappedDek: payload.encrypted.wrappedDek,
      keyVersion: payload.encrypted.keyVersion,
      secretVersion: 1,
      secretFingerprint: payload.currentFp.fingerprint,
      fingerprintVersion: payload.currentFp.fingerprintVersion,
      status: 'active',
      validationStatus: 'untested',
      fingerprintPairs: payload.fingerprintPairs,
    });

    // Delete credential while validation is in flight
    await deleteCredential(dbConn.db, testUserId, testProjectId, created.id);

    // Attempt to apply validation CAS
    const deleteCasResult = await applyValidationCas(dbConn.db, testUserId, {
      projectId: testProjectId,
      credentialId: created.id,
      expectedSecretVersion: 1,
      expectedFingerprint: payload.currentFp.fingerprint,
      expectedFingerprintVersion: payload.currentFp.fingerprintVersion,
      probeStartedAt: new Date(),
      validationStatus: 'valid',
      validatedAt: new Date(),
      validationError: null,
      discoveredModels: ['models/gemini-1.5-flash'],
    });

    expect(deleteCasResult.ok).toBe(false);
    if (deleteCasResult.ok) throw new Error('Expected missing credential to fail CAS');
    expect(deleteCasResult.reason).toBe('not_found');

    // Confirm no resurrected credential
    const missing = await getCredentialById(dbConn.db, testUserId, testProjectId, created.id);
    expect(missing).toBeNull();
  });

  it('Test 4 — Concurrent duplicate credential creation: exactly one succeeds and duplicate rejects cleanly with DuplicateCredentialError', async () => {
    const sharedKey = 'AIzaSyTest4-ConcurrentDuplicate-Key-999';
    const payload1 = buildCredPayload(sharedKey, 'Duplicate Attempt 1');
    const payload2 = buildCredPayload(sharedKey, 'Duplicate Attempt 2');

    const results = await Promise.allSettled([
      createCredential(dbConn.db, testUserId, {
        credentialId: payload1.credentialId,
        projectId: testProjectId,
        providerId: geminiProviderId,
        label: payload1.label,
        keyMask: maskApiKey(sharedKey),
        encryptedSecret: payload1.encrypted.encryptedSecret,
        wrappedDek: payload1.encrypted.wrappedDek,
        keyVersion: payload1.encrypted.keyVersion,
        secretVersion: 1,
        secretFingerprint: payload1.currentFp.fingerprint,
        fingerprintVersion: payload1.currentFp.fingerprintVersion,
        status: 'active',
        validationStatus: 'untested',
        fingerprintPairs: payload1.fingerprintPairs,
      }),
      createCredential(dbConn.db, testUserId, {
        credentialId: payload2.credentialId,
        projectId: testProjectId,
        providerId: geminiProviderId,
        label: payload2.label,
        keyMask: maskApiKey(sharedKey),
        encryptedSecret: payload2.encrypted.encryptedSecret,
        wrappedDek: payload2.encrypted.wrappedDek,
        keyVersion: payload2.encrypted.keyVersion,
        secretVersion: 1,
        secretFingerprint: payload2.currentFp.fingerprint,
        fingerprintVersion: payload2.currentFp.fingerprintVersion,
        status: 'active',
        validationStatus: 'untested',
        fingerprintPairs: payload2.fingerprintPairs,
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    const error = (rejected[0] as PromiseRejectedResult).reason;
    expect(error).toBeInstanceOf(DuplicateCredentialError);
  });

  it('Test 5 — Concurrent rotation: optimistic concurrency control allows exactly one update and returns conflict for stale version', async () => {
    const initialKey = 'AIzaSyTest5-ConcurrentRotationInit-111';
    const payload = buildCredPayload(initialKey, 'CAS Test 5 Key');

    const created = await createCredential(dbConn.db, testUserId, {
      credentialId: payload.credentialId,
      projectId: testProjectId,
      providerId: geminiProviderId,
      label: payload.label,
      keyMask: maskApiKey(initialKey),
      encryptedSecret: payload.encrypted.encryptedSecret,
      wrappedDek: payload.encrypted.wrappedDek,
      keyVersion: payload.encrypted.keyVersion,
      secretVersion: 1,
      secretFingerprint: payload.currentFp.fingerprint,
      fingerprintVersion: payload.currentFp.fingerprintVersion,
      status: 'active',
      validationStatus: 'untested',
      fingerprintPairs: payload.fingerprintPairs,
    });

    const capturedSecretVersion = created.secretVersion; // 1

    // Prepare two different rotated keys
    const rotKeyA = 'AIzaSyTest5-Rotated-A-222222222222';
    const rotKeyB = 'AIzaSyTest5-Rotated-B-333333333333';

    const encA = encryptCredentialSecret({
      plaintext: rotKeyA,
      projectId: testProjectId,
      credentialId: created.id,
      providerSlug: geminiProviderSlug,
      keyring: kekKeyring,
    });
    const fpA = computeAllCredentialFingerprints(
      fpKeyringV1,
      testProjectId,
      geminiProviderSlug,
      rotKeyA,
    ).map((f) => ({ fingerprintVersion: f.version, fingerprint: f.fingerprint }));

    const encB = encryptCredentialSecret({
      plaintext: rotKeyB,
      projectId: testProjectId,
      credentialId: created.id,
      providerSlug: geminiProviderSlug,
      keyring: kekKeyring,
    });
    const fpB = computeAllCredentialFingerprints(
      fpKeyringV1,
      testProjectId,
      geminiProviderSlug,
      rotKeyB,
    ).map((f) => ({ fingerprintVersion: f.version, fingerprint: f.fingerprint }));

    // Both attempt rotation using capturedSecretVersion = 1 concurrently
    const results = await Promise.allSettled([
      rotateCredential(dbConn.db, testUserId, testProjectId, created.id, {
        capturedSecretVersion,
        keyMask: maskApiKey(rotKeyA),
        encryptedSecret: encA.encryptedSecret,
        wrappedDek: encA.wrappedDek,
        keyVersion: encA.keyVersion,
        secretFingerprint: fpA[0]!.fingerprint,
        fingerprintVersion: fpA[0]!.fingerprintVersion,
        fingerprintPairs: fpA,
        validationStatus: 'untested',
      }),
      rotateCredential(dbConn.db, testUserId, testProjectId, created.id, {
        capturedSecretVersion,
        keyMask: maskApiKey(rotKeyB),
        encryptedSecret: encB.encryptedSecret,
        wrappedDek: encB.wrappedDek,
        keyVersion: encB.keyVersion,
        secretFingerprint: fpB[0]!.fingerprint,
        fingerprintVersion: fpB[0]!.fingerprintVersion,
        fingerprintPairs: fpB,
        validationStatus: 'untested',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    const error = (rejected[0] as PromiseRejectedResult).reason;
    expect(error).toBeInstanceOf(ConcurrentModificationError);

    // Verify database state is at secretVersion 2
    const finalCred = await getCredentialById(dbConn.db, testUserId, testProjectId, created.id);
    expect(finalCred!.secretVersion).toBe(2);
  });

  it('Test 6 — Validation status independence: failed validation does NOT disable active credential, successful validation does NOT enable disabled credential', async () => {
    const rawKey = 'AIzaSyTest6-IndependenceKey-55555';
    const payload = buildCredPayload(rawKey, 'CAS Test 6 Key');

    const created = await createCredential(dbConn.db, testUserId, {
      credentialId: payload.credentialId,
      projectId: testProjectId,
      providerId: geminiProviderId,
      label: payload.label,
      keyMask: maskApiKey(rawKey),
      encryptedSecret: payload.encrypted.encryptedSecret,
      wrappedDek: payload.encrypted.wrappedDek,
      keyVersion: payload.encrypted.keyVersion,
      secretVersion: 1,
      secretFingerprint: payload.currentFp.fingerprint,
      fingerprintVersion: payload.currentFp.fingerprintVersion,
      status: 'active',
      validationStatus: 'untested',
      fingerprintPairs: payload.fingerprintPairs,
    });

    expect(created.status).toBe('active');

    // Case 1: Validation probe fails with invalid / error status
    const failCas = await applyValidationCas(dbConn.db, testUserId, {
      projectId: testProjectId,
      credentialId: created.id,
      expectedSecretVersion: 1,
      expectedFingerprint: payload.currentFp.fingerprint,
      expectedFingerprintVersion: payload.currentFp.fingerprintVersion,
      probeStartedAt: new Date(),
      validationStatus: 'invalid',
      validatedAt: new Date(),
      validationError: 'API_KEY_INVALID: Key has expired upstream',
      discoveredModels: [],
    });

    expect(failCas.ok).toBe(true);
    if (!failCas.ok) throw new Error('Expected CAS to succeed');
    // User status MUST remain 'active' even when validation is invalid
    expect(failCas.credential.status).toBe('active');
    expect(failCas.credential.validationStatus).toBe('invalid');
    expect(failCas.credential.lastValidationError).toContain('API_KEY_INVALID');

    // Case 2: User manually disables credential
    await updateCredentialMetadata(dbConn.db, testUserId, testProjectId, created.id, {
      status: 'disabled',
    });
    const disabled = await getCredentialById(dbConn.db, testUserId, testProjectId, created.id);
    expect(disabled!.status).toBe('disabled');

    // Case 3: Re-validation succeeds on disabled credential
    const successCas = await applyValidationCas(dbConn.db, testUserId, {
      projectId: testProjectId,
      credentialId: created.id,
      expectedSecretVersion: 1,
      expectedFingerprint: payload.currentFp.fingerprint,
      expectedFingerprintVersion: payload.currentFp.fingerprintVersion,
      probeStartedAt: new Date(),
      validationStatus: 'valid',
      validatedAt: new Date(),
      validationError: null,
      discoveredModels: ['models/gemini-1.5-flash'],
    });

    expect(successCas.ok).toBe(true);
    if (!successCas.ok) throw new Error('Expected CAS to succeed');
    // User status MUST remain 'disabled' even when validation is valid!
    expect(successCas.credential.status).toBe('disabled');
    expect(successCas.credential.validationStatus).toBe('valid');
  });

  it('Test 7 — Fingerprint backfill tool verification: backfills missing v2 fingerprints idempotently and detects cross-version duplicates', async () => {
    const rawKey = 'AIzaSyTest7-BackfillKey-7777777777';
    // Initially created with keyring having v1 only
    const payload = buildCredPayload(rawKey, 'Backfill Test Key', fpKeyringV1);

    const created = await createCredential(dbConn.db, testUserId, {
      credentialId: payload.credentialId,
      projectId: testProjectId,
      providerId: geminiProviderId,
      label: payload.label,
      keyMask: maskApiKey(rawKey),
      encryptedSecret: payload.encrypted.encryptedSecret,
      wrappedDek: payload.encrypted.wrappedDek,
      keyVersion: payload.encrypted.keyVersion,
      secretVersion: 1,
      secretFingerprint: payload.currentFp.fingerprint,
      fingerprintVersion: payload.currentFp.fingerprintVersion,
      status: 'active',
      validationStatus: 'untested',
      fingerprintPairs: payload.fingerprintPairs, // only v1
    });

    const initialVersions = await getCredentialFingerprintVersions(
      dbConn.db,
      testUserId,
      created.id,
    );
    expect(initialVersions).toEqual([1]);

    // Run backfill with multi-version keyring (v1 + v2)
    const summary1 = await backfillProjectFingerprints({
      dbConn,
      actorUserId: testUserId,
      projectId: testProjectId,
      kekKeyring,
      fingerprintKeyring: fpKeyringMulti,
    });

    expect(summary1.credentialsNeedingBackfill).toBeGreaterThanOrEqual(1);
    expect(summary1.fingerprintsInserted).toBeGreaterThanOrEqual(1);

    // Verify v2 fingerprint is now present in DB
    const updatedVersions = await getCredentialFingerprintVersions(
      dbConn.db,
      testUserId,
      created.id,
    );
    expect(updatedVersions.sort()).toEqual([1, 2]);

    // Second run should be completely idempotent (0 inserted)
    const summary2 = await backfillProjectFingerprints({
      dbConn,
      actorUserId: testUserId,
      projectId: testProjectId,
      kekKeyring,
      fingerprintKeyring: fpKeyringMulti,
    });
    expect(summary2.credentialsNeedingBackfill).toBe(0);
    expect(summary2.fingerprintsInserted).toBe(0);

    // Verify cross-version duplicate detection:
    // If a new request presents rawKey with fpKeyringMulti, it must be detected as duplicate
    const dupPayload = buildCredPayload(rawKey, 'Attempt Duplicate via v2', fpKeyringMulti);
    await expect(
      createCredential(dbConn.db, testUserId, {
        credentialId: dupPayload.credentialId,
        projectId: testProjectId,
        providerId: geminiProviderId,
        label: dupPayload.label,
        keyMask: maskApiKey(rawKey),
        encryptedSecret: dupPayload.encrypted.encryptedSecret,
        wrappedDek: dupPayload.encrypted.wrappedDek,
        keyVersion: dupPayload.encrypted.keyVersion,
        secretVersion: 1,
        secretFingerprint: dupPayload.currentFp.fingerprint,
        fingerprintVersion: dupPayload.currentFp.fingerprintVersion,
        status: 'active',
        validationStatus: 'untested',
        fingerprintPairs: dupPayload.fingerprintPairs,
      }),
    ).rejects.toThrow(DuplicateCredentialError);
  });
});
