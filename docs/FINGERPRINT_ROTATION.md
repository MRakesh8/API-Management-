# NOVA AI API HUB — Provider Credential Fingerprint Key Rotation Runbook

## Overview

Provider credentials in NOVA AI API HUB use HMAC-SHA256 fingerprints to enforce duplicate key prevention within projects and providers without ever storing plaintext API keys. Fingerprints are stored in the `credential_fingerprints` table and indexed with a database-level unique constraint:

```sql
UNIQUE (project_id, provider_id, fingerprint_version, fingerprint)
```

To rotate the secret used for fingerprinting without causing duplicate insertion anomalies, NOVA implements a **multi-version keyring** architecture.

---

## Keyring Configuration

The active fingerprint keys are configured via environment variables:

- `CREDENTIAL_FINGERPRINT_SECRET`: The primary secret key material (must be >=32 random characters in production).
- `CREDENTIAL_FINGERPRINT_CURRENT_VERSION`: An integer defining the current active version (e.g. `1`, `2`, `3`).
- `CREDENTIAL_FINGERPRINT_SECRET_V<n>`: Historic active keys retained for dual-lookup (e.g. `CREDENTIAL_FINGERPRINT_SECRET_V1`).

---

## Safe Operational Rotation Sequence

When rotating the fingerprint secret from Version $N$ to Version $N+1$:

### Step 1: Deploy Dual-Keyring Configuration (Retention Phase)

Before retiring Version $N$, configure both Version $N$ and Version $N+1$ concurrently:

```env
# Set Version 2 as the new current version
CREDENTIAL_FINGERPRINT_CURRENT_VERSION=2
CREDENTIAL_FINGERPRINT_SECRET=<new-32-byte-secret-key-v2>

# Retain Version 1 in the keyring
CREDENTIAL_FINGERPRINT_SECRET_V1=<existing-secret-key-v1>
```

**State at this step:**
- Newly submitted or rotated credentials generate and store fingerprints for BOTH Version 1 and Version 2.
- Duplicate detection queries match candidate fingerprints across BOTH Version 1 and Version 2.
- Live credential validations (`POST /validate`) opportunistically backfill Version 2 fingerprints onto existing Version 1 credentials.

---

### Step 2: Run Idempotent Fingerprint Backfill

Execute the backfill procedure to generate Version $N+1$ fingerprints for all existing credentials that have not yet been validated:

```typescript
import { backfillProjectFingerprints } from './fingerprintBackfill.js';

const result = await backfillProjectFingerprints({
  dbConn,
  actorUserId,
  projectId,
  kekKeyring,
  fingerprintKeyring,
});
// result: { totalCredentialsExamined, credentialsNeedingBackfill, fingerprintsInserted }
```

**Safety Guarantees:**
- Decrypts secrets in memory ONLY for credentials missing the target keyring version.
- Wipes plaintext secrets from memory immediately after fingerprint generation.
- Uses `ON CONFLICT DO NOTHING` to guarantee idempotency (safe to re-run).
- Never modifies user-controlled credential status or secret versions.

---

### Step 3: Verify All Active Credentials Have Version $N+1$ Fingerprints

Query `credential_fingerprints` to ensure zero credentials remain without Version $N+1$:

```sql
SELECT pc.id, pc.label
FROM provider_credentials pc
WHERE NOT EXISTS (
  SELECT 1 FROM credential_fingerprints cf
  WHERE cf.credential_id = pc.id AND cf.fingerprint_version = 2
);
```

---

### Step 4: Retire Old Secret Version $N$

Once all credentials have Version $N+1$ fingerprints stored, retire Version $N$ by removing `CREDENTIAL_FINGERPRINT_SECRET_V1` from the environment:

```env
CREDENTIAL_FINGERPRINT_CURRENT_VERSION=2
CREDENTIAL_FINGERPRINT_SECRET=<secret-key-v2>
# CREDENTIAL_FINGERPRINT_SECRET_V1 removed
```

Optionally purge historic Version 1 rows from `credential_fingerprints` if database storage reclamation is required:

```sql
DELETE FROM credential_fingerprints WHERE fingerprint_version = 1;
```
