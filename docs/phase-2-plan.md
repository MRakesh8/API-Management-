# NOVA AI API HUB — Phase 2 Implementation Plan (Revised v3 — Final)

> **Planning Phase Only:** No Phase 2 source code, SQL migrations, dependency installations, Phase 1 modifications, or Git operations (`git init` / commits) have been executed. Implementation begins **only after** explicit approval of this revised plan.

---

## Change Summary (v2 -> v3 Final Corrections)

1. **Multi-Version Fingerprint Mapping Table & Rotation Lifecycle (Section 2 & 3):**
   - Replaced the single-row `UNIQUE(project_id, secret_fingerprint)` check with a dedicated **`credential_fingerprints`** table enforced by `UNIQUE(project_id, provider_id, fingerprint_version, fingerprint)`, `UNIQUE(credential_id, fingerprint_version)`, a composite FK `(credential_id, project_id, owner_user_id, provider_id)` referencing `provider_credentials`, and full `ENABLE` + `FORCE ROW LEVEL SECURITY`.
   - On `POST /credentials` and `POST /credentials/:id/rotate`, the server computes HMAC fingerprints for **all** configured keyring versions (`CREDENTIAL_FINGERPRINT_SECRET_V1..Vn`) and inserts/replaces rows for all active versions atomically, guaranteeing duplicate detection even when an existing row only has a `v1` fingerprint and a duplicate submission arrives under `v2`, including under concurrent races (`23505` -> `409 DUPLICATE_CREDENTIAL`).
   - Added safe retirement workflow: opportunistic backfill on decrypt (`POST /validate`) + dedicated idempotent backfill job (`backfillCredentialFingerprints`) + SQL pre-retirement readiness verification (`0` rows missing the target version) before removing an old `CREDENTIAL_FINGERPRINT_SECRET_Vx` secret and pruning legacy fingerprint rows.
2. **Concurrency-Safe Validation, Rotation & Deletion Guards (Section 2, 3, 6 & 8):**
   - Added monotonic **`secret_version`** (plus `last_validation_started_at`) on `provider_credentials` and full **Optimistic Concurrency Control (OCC)** across `validate` and `rotate` while keeping all external HTTP calls strictly outside database transactions.
   - Validation captures `(secret_version, secret_fingerprint, fingerprint_version, probeStartedAt)` in *Short Tx #1* before decrypting/probing; *Short Tx #2* performs a conditional CAS `UPDATE` requiring all captured tokens to match and never touches `status`.
   - If the credential was rotated (`409 STALE_VALIDATION_CONFLICT`) or deleted (`404 NOT_FOUND`) while the probe was in flight, the stale validation result is discarded cleanly without altering the newer credential state.
   - `POST /credentials/:id/rotate` applies server-side OCC (`WHERE secret_version = $capturedSecretVersion`) plus optional client `expectedSecretVersion`; on `0` updated rows it aborts cleanly (`409 CONCURRENT_MODIFICATION` or `404 NOT_FOUND`) before modifying `credential_fingerprints`.
3. **Hardened SSRF / DNS / Redirect / Streaming Bounds & Error Hygiene Tests (Section 4, 5 & 8):**
   - Extended `urlGuard.ts` beyond syntactic host checks to perform pre-flight `dns.lookup(..., { all: true })` validation rejecting private, loopback, CGNAT, link-local, multicast, unspecified, ULA, and IPv4-mapped IPv6 (`::ffff:...`) addresses alongside exact hostname allowlist (`generativelanguage.googleapis.com`), HTTPS-only, no userinfo, and `redirect: 'manual'`.
   - Enforced streamed byte-counting (`1_048_576` bytes = 1 MB max even when `Content-Length` is absent or chunked), per-page timeout (`8_000 ms`), total multi-page discovery budget (`15_000 ms`), max `10` pages, malformed/HTML/empty body safety (`error`, never `invalid`), and test assertions verifying zero raw upstream response bodies or request/response headers appear in logs, error payloads, or `audit_logs`.

*(All approved v2 decisions remain intact: separated `status` vs `validation_status`, `credentialId`-bound envelope AAD on both secret and wrapped DEK, `CREDENTIAL_FINGERPRINT_SECRET` isolation from `MASTER_KEK`/`API_KEY_PEPPER`, Gemini `nextPageToken` pagination & `generateContent` parsing, conservative `model_registry` seeding, OpenAI/Groq stored-only as Planned Phase 3, zero `nova_gw_runtime` Phase 2 grants, Guest-first auth, and `git diff --cached` pre-commit secret inspection.)*

---

## 1. Architecture & Credential State Machine

### Resource Hierarchy (Same-Provider & Mixed-Provider Groups)

```mermaid
flowchart TB
    User["User (Internal UUID)"] -->|owns 1:N| Project["Project (owner_user_id, id)"]
    Project -->|issues 1:N| NovaKeys["NOVA Project API Keys (Phase 1)"]
    Project -->|contains 1:N| Groups["API Groups\n(Same-Provider OR Mixed-Provider)"]
    Project -->|owns 1:N| Creds["Provider Credentials Vault\n(Envelope Encrypted AES-256-GCM + secret_version)"]
    Creds -->|1:N versions| FPs["credential_fingerprints\n(UNIQUE per project, provider, fp_version, fp)"]
    Groups <-->|"M:N via group_credentials\n(Enforced Same Project & Owner)"| Creds
    Project -->|configures 1:N| Policies["Routing Policies (Config Scaffold)"]
    Groups -->|optional 1:1| Policies
    Providers["Global Providers Catalog\n(Gemini Live Validation; OpenAI/Groq Planned Phase 3)"] -->|typed 1:N| Creds
    Providers -->|offers 1:N| Models["Global Model Registry"]
```

- **Project-Owned Credential Vault + `group_credentials`:** Credentials live inside a Project (`project_id`, `owner_user_id`) and can be assigned to zero, one, or multiple Groups within that **same** Project without re-entering secrets.
- **Same-Provider & Mixed-Provider Support:** `api_groups` has no single-provider lock; Group composition (`empty`, `same_provider`, `mixed_provider`) derives from assigned credentials' providers.
- **Phase 2 Scope Boundary:**
  - **Gemini:** Encrypted storage, masking, live validation, and paginated model discovery.
  - **OpenAI & Groq:** Encrypted storage, masking, and mixed-provider Group assignment **only**; live validation and inference remain **Planned (Phase 3)**.
  - **No Gateway Inference / Routing Execution:** Gateway does **not** decrypt credentials or route inference traffic in Phase 2 (`nova_gw_runtime` receives zero Phase 2 privileges).
  - **Guest-First Preserved:** Public pages stay accessible without login; private actions continue requiring Google OAuth + `HttpOnly` sessions + CSRF.

### Credential State Machine (`status` vs. `validation_status`)

1. **`status` (`active | disabled`) — Strictly User-Controlled Administrative State:**
   - Default: `'active'`.
   - Controlled solely by explicit user enable/disable actions (`PATCH /credentials/:id`).
   - Network failures, timeouts, `429`, `5xx`, confirmed invalid-key probe results, or validation/rotation concurrency transitions **never** automatically alter `status`.
   - Successful validation (`validation_status -> 'valid'`) **never** automatically re-enables a credential whose `status` is `'disabled'`.
2. **`validation_status` (`untested | valid | invalid | error`) — System-Observed Probe State:**
   - Default: `'untested'`.

```mermaid
stateDiagram-v2
    [*] --> untested: Credential Created
    untested --> valid: Probe 200 OK (generateContent models parsed)
    untested --> invalid: Probe 401 OR 400/403 API_KEY_INVALID / API_KEY_EXPIRED
    untested --> error: Probe 429, 5xx, Timeout, Redirect, SSRF, Oversize, Malformed, or 403 Config
    valid --> invalid: Re-validation confirms invalid/revoked key
    valid --> error: Re-validation hits transient/config/network error
    error --> valid: Re-validation 200 OK
    error --> invalid: Re-validation confirms invalid key
    invalid --> valid: Re-validation 200 OK (if key restored upstream)
    invalid --> untested: Key Rotated (POST /rotate without validateOnRotate)
    valid --> untested: Key Rotated (POST /rotate without validateOnRotate)
    error --> untested: Key Rotated (POST /rotate without validateOnRotate)
```

3. **Recovery After `validation_status = 'invalid'`:**
   - **Path A (Rotate Secret):** `POST /credentials/:id/rotate` replaces the encrypted secret, increments `secret_version`, updates `key_mask` and `credential_fingerprints`, resets `validation_status = 'untested'` (or probes new secret if `validateOnRotate = true`), and preserves user `status`.
   - **Path B (Re-Validate Existing Secret):** If an upstream key was restored in Google Cloud, `POST /credentials/:id/validate` probes the current version; on `200 OK`, `validation_status` becomes `'valid'`.
4. **Future Gateway Eligibility Rule (Phase 3 / Phase 5 Contract):**
   Eligible **if and only if**:
   - `provider_credentials.status === 'active'` **AND**
   - `provider_credentials.validation_status !== 'invalid'` **AND**
   - `group_credentials.is_enabled === true` and `api_groups.is_enabled === true` *(plus Phase 4/5 circuit-breaker state, cooldown, and requested model/capability match)*.

---

## 2. Database Design (`0004_phase2_groups_credentials.sql`)

> Migrations `0001`, `0002`, and `0003` remain untouched. Phase 2 adds **only** forward-only migration `0004_phase2_groups_credentials.sql`.

### Global Catalog Tables (`GRANT SELECT` to `nova_app`)

1. **`providers`**:
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `slug text NOT NULL UNIQUE` (`'gemini'`, `'openai'`, `'groq'`), `display_name text NOT NULL`, `base_url text NOT NULL`, `auth_scheme text NOT NULL` (`'x-goog-api-key'`, `'bearer'`), `is_active boolean NOT NULL DEFAULT true`, `supports_validation boolean NOT NULL DEFAULT false`, `capabilities_json jsonb NOT NULL DEFAULT '{}'::jsonb`, `created_at timestamptz NOT NULL DEFAULT now()`.
   - Seeds: `gemini` (`supports_validation=true`, `adapterStatus='active'`); `openai` & `groq` (`supports_validation=false`, `adapterStatus='planned'`).
2. **`model_registry`**:
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE`, `model_id text NOT NULL`, `display_name text NOT NULL`, `capabilities_json jsonb NOT NULL DEFAULT '{}'::jsonb`, `context_window integer`, `max_output_tokens integer`, `is_active boolean NOT NULL DEFAULT false`, `availability_source text NOT NULL DEFAULT 'catalog' CHECK (availability_source IN ('catalog', 'discovered'))`, `created_at timestamptz NOT NULL DEFAULT now()`, `UNIQUE(provider_id, model_id)`.
   - **Seed Policy:** Unverified catalog stubs stay `is_active = false`; authoritative per-credential availability comes from `provider_credentials.discovered_models_json`.

### Tenant-Owned Tables (`ENABLE` + `FORCE ROW LEVEL SECURITY`)

3. **`api_groups`**:
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `project_id uuid NOT NULL`, `owner_user_id uuid NOT NULL`, `name text NOT NULL`, `description text NOT NULL DEFAULT ''`, `is_enabled boolean NOT NULL DEFAULT true`, `priority_tier integer NOT NULL DEFAULT 1 CHECK (priority_tier >= 1 AND priority_tier <= 100)`, `weight integer NOT NULL DEFAULT 100 CHECK (weight >= 1 AND weight <= 1000)`, `routing_mode text NOT NULL DEFAULT 'hybrid' CHECK (routing_mode IN ('hybrid'))`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()`.
   - Constraints: `FOREIGN KEY (project_id, owner_user_id) REFERENCES projects(id, owner_user_id) ON DELETE CASCADE`, `UNIQUE(project_id, name)`, `UNIQUE(id, project_id, owner_user_id)`.
   - Index: `INDEX(project_id, is_enabled, priority_tier)`.
4. **`provider_credentials`**:
   - `id uuid PRIMARY KEY` *(pre-generated UUID before encryption so `credentialId` binds AAD)*
   - `project_id uuid NOT NULL`, `owner_user_id uuid NOT NULL`
   - `provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE RESTRICT`
   - `label text NOT NULL`, `key_mask text NOT NULL`
   - `encrypted_secret text NOT NULL`, `wrapped_dek text NOT NULL`
   - `key_version integer NOT NULL DEFAULT 1 CHECK (key_version >= 1)`
   - **`secret_version integer NOT NULL DEFAULT 1 CHECK (secret_version >= 1)`** *(monotonically incremented on every key rotation for OCC & stale-probe protection)*
   - `secret_fingerprint text NOT NULL`, `fingerprint_version integer NOT NULL DEFAULT 1 CHECK (fingerprint_version >= 1)` *(stores current active version snapshot paired with `credential_fingerprints`)*
   - `quota_scope_tag text`
   - `status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled'))`
   - `validation_status text NOT NULL DEFAULT 'untested' CHECK (validation_status IN ('untested', 'valid', 'invalid', 'error'))`
   - `last_validated_at timestamptz`, **`last_validation_started_at timestamptz`**, `last_validation_error text`
   - `discovered_models_json jsonb NOT NULL DEFAULT '[]'::jsonb`
   - `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()`
   - Constraints:
     - `FOREIGN KEY (project_id, owner_user_id) REFERENCES projects(id, owner_user_id) ON DELETE CASCADE`
     - `UNIQUE(id, project_id, owner_user_id)`
     - **`UNIQUE(id, project_id, owner_user_id, provider_id)`** *(composite target for `credential_fingerprints`)*
   - Index: `INDEX(project_id, provider_id, status)`.
5. **`credential_fingerprints`** *(Multi-Version Duplicate & Concurrency Authority)*:
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `project_id uuid NOT NULL`
   - `owner_user_id uuid NOT NULL`
   - `provider_id uuid NOT NULL`
   - `credential_id uuid NOT NULL`
   - `fingerprint_version integer NOT NULL CHECK (fingerprint_version >= 1)`
   - `fingerprint text NOT NULL`
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - Constraints:
     - `FOREIGN KEY (credential_id, project_id, owner_user_id, provider_id) REFERENCES provider_credentials(id, project_id, owner_user_id, provider_id) ON DELETE CASCADE`
     - **`UNIQUE(project_id, provider_id, fingerprint_version, fingerprint)`** *(atomic DB protection across ALL supported versions and concurrent inserts/rotates)*
     - **`UNIQUE(credential_id, fingerprint_version)`** *(at most one fingerprint per version per credential)*
   - Indexes: `INDEX(credential_id)`, `INDEX(fingerprint_version)`.
6. **`group_credentials`**:
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `project_id uuid NOT NULL`, `owner_user_id uuid NOT NULL`, `group_id uuid NOT NULL`, `credential_id uuid NOT NULL`, `is_enabled boolean NOT NULL DEFAULT true`, `weight integer NOT NULL DEFAULT 100 CHECK (weight >= 1 AND weight <= 1000)`, `created_at timestamptz NOT NULL DEFAULT now()`.
   - Composite FKs to `api_groups(id, project_id, owner_user_id)` and `provider_credentials(id, project_id, owner_user_id)` (`ON DELETE CASCADE`), `UNIQUE(group_id, credential_id)`.
7. **`routing_policies`** *(Configuration Scaffold)*:
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `project_id uuid NOT NULL`, `owner_user_id uuid NOT NULL`, `group_id uuid`, `strategy text NOT NULL DEFAULT 'hybrid' CHECK (strategy IN ('hybrid'))`, `model_aliases_json jsonb NOT NULL DEFAULT '{}'::jsonb`, `failover_enabled boolean NOT NULL DEFAULT true`, `timeout_ms integer NOT NULL DEFAULT 30000 CHECK (timeout_ms >= 1000 AND timeout_ms <= 300000)`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()`.

### Role Grants & RLS Summary

- `GRANT SELECT ON providers, model_registry TO nova_app;`
- `GRANT SELECT, INSERT, UPDATE, DELETE ON api_groups, provider_credentials, credential_fingerprints, group_credentials, routing_policies TO nova_app;`
- All 5 tenant-owned tables (`api_groups`, `provider_credentials`, `credential_fingerprints`, `group_credentials`, `routing_policies`) enable `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` (`owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid`).
- `nova_cp_runtime` retains `NOINHERIT` and executes exclusively through `withTenantTx`.
- `nova_gw_runtime` receives **zero** grants on all Phase 2 tables. Zero `SECURITY DEFINER` functions added.

---

## 3. Fingerprint Rotation, Concurrency & Transaction Design

### Fingerprint Secret Rotation & Duplicate Detection

```mermaid
flowchart TB
    Submit["Incoming Plaintext Key K\n(projectId, providerId, providerSlug)"] --> Compute["Compute HMAC for ALL active keyring versions\nV = [v1, v2, ...] -> [(1, fp1), (2, fp2), ...]"]
    Compute --> Check["Tx #1: Query credential_fingerprints\nWHERE project_id = $p AND provider_id = $prov\nAND (version, fp) IN [(1, fp1), (2, fp2), ...]\nAND credential_id != $targetIfRotate"]
    Check -->|Match Found| Conflict["409 DUPLICATE_CREDENTIAL\n(No Probe Needed)"]
    Check -->|No Match| Write["Tx #2: Write provider_credentials + INSERT ALL [(1, fp1), (2, fp2), ...]\ninto credential_fingerprints"]
    Write -->|Concurrent Race Hits UNIQUE Index| Rollback["SQLSTATE 23505 -> Rollback Tx #2 -> 409 DUPLICATE_CREDENTIAL"]
    Write -->|Committed| Done["201 Created / 200 Rotated"]
```

- **Dedicated Keyring (`CREDENTIAL_FINGERPRINT_SECRET_V1..Vn` + `CREDENTIAL_FINGERPRINT_CURRENT_VERSION`):** Separate from `MASTER_KEK`, `API_KEY_PEPPER`, `SESSION_SECRET`, and `OAUTH_TX_SECRET` (following the Zod env validation pattern in [`apps/control-plane/src/config.ts`](../apps/control-plane/src/config.ts) and HMAC helpers in [`packages/security/src/crypto.ts`](../packages/security/src/crypto.ts)).
- **Solving the `v1 -> v2` Duplicate Scenario:**
  1. Credential C1 was created under `v1`, so `credential_fingerprints` holds `(C1, version=1, fp1)`.
  2. Ops rotates `CREDENTIAL_FINGERPRINT_CURRENT_VERSION = 2` while retaining `V1` in the keyring (`activeVersions = [1, 2]`).
  3. Same key `K` is submitted for `(projectId, providerId)`.
  4. The service computes **both** `(1, fp1)` and `(2, fp2)`.
  5. *Tx #1* checks both pairs in `credential_fingerprints` and detects C1's `(1, fp1)` row -> immediate `409 DUPLICATE_CREDENTIAL`.
  6. *Concurrent protection:* In *Tx #2*, inserting ALL configured pairs `[(1, fp1), (2, fp2)]` inside the same database transaction means even if two requests race past *Tx #1*, or one server runs `V1`-only and another runs `V1+V2` during a rolling upgrade, PostgreSQL's `UNIQUE(project_id, provider_id, fingerprint_version, fingerprint)` deterministically rejects the loser with `23505` -> atomic rollback -> `409 DUPLICATE_CREDENTIAL`.
- **Safe Retirement of Old Fingerprint Version (`v1`):**
  1. **Opportunistic + Explicit Backfill:**
     - Whenever *Tx #1* decrypts a credential for live `POST /validate`, missing current-version fingerprints can be safely appended inside *Tx #2* (`INSERT ... ON CONFLICT (credential_id, fingerprint_version) DO NOTHING`) strictly gated on matching `secret_version` and only when validation succeeds/commits cleanly.
     - Operators also run an idempotent backfill routine (`backfillCredentialFingerprints`) using `withTenantTx` per credential batch to unwrap each credential missing a `v2` row, compute `(2, fp2)` from plaintext, insert into `credential_fingerprints`, and update `provider_credentials.secret_fingerprint` / `fingerprint_version = 2` (guarded by `WHERE secret_version = $capturedSecretVersion`).
  2. **Pre-Retirement Readiness Gate:**
     - Verify `SELECT COUNT(*) FROM provider_credentials pc WHERE NOT EXISTS (SELECT 1 FROM credential_fingerprints cf WHERE cf.credential_id = pc.id AND cf.fingerprint_version = $newVersion)` returns `0`.
  3. **Retirement & Pruning:**
     - Remove `CREDENTIAL_FINGERPRINT_SECRET_V1` from env configuration (keeping `V2`+) and execute `DELETE FROM credential_fingerprints WHERE fingerprint_version < $minRetainedVersion`.

### Non-Blocking Transactions & Optimistic Concurrency Control (OCC)

**Invariant:** No database transaction or connection is ever held open while waiting on an upstream provider HTTP call.

1. **`POST /api/cp/projects/:projectId/credentials` (Create):**
   - *Short Tx #1 (`withTenantTx`):* Verify Project & Provider exist, compute all keyring fingerprints `[(v, fp_v)]`, check `credential_fingerprints` for `(project_id, provider_id, version, fp)` match (`409 DUPLICATE_CREDENTIAL` early exit), **commit/close Tx #1**.
   - *External Call (Outside DB Tx):* If `validateOnSave = true` and `provider.supportsValidation === true`, call `GeminiProviderDriver.validateCredential(apiKey)`.
   - *Short Tx #2 (`withTenantTx`):* Pre-generate `credentialId = crypto.randomUUID()`, seal envelope with `credentialId`-bound AAD, insert into `provider_credentials` (`secret_version = 1`, `status = 'active'`, observed `validation_status`), insert **all** `[(v, fp_v)]` into `credential_fingerprints`, insert `audit_logs`, **commit**. Catch SQLSTATE `23505` -> `409 DUPLICATE_CREDENTIAL`.
2. **`POST /api/cp/projects/:projectId/credentials/:credentialId/validate` (Validate):**
   - *Short Tx #1 (`withTenantTx`):* Read credential row, verify ownership & `supportsValidation`, capture concurrency tokens:
     - `expectedSecretVersion = row.secret_version`
     - `expectedFingerprint = row.secret_fingerprint`
     - `expectedFingerprintVersion = row.fingerprint_version`
     - `probeStartedAt = new Date()`
     Decrypt secret in memory, **commit/close Tx #1**.
   - *External Call (Outside DB Tx):* Probe Gemini using captured decrypted key.
   - *Short Tx #2 (`withTenantTx`):* Conditional Compare-And-Swap (CAS) update — **never updates `status`**:
     ```sql
     UPDATE provider_credentials
     SET
       validation_status = $validationStatus,
       last_validated_at = $validatedAt,
       last_validation_started_at = $probeStartedAt,
       last_validation_error = $validationError,
       discovered_models_json = $discoveredModelsJson,
       updated_at = now()
     WHERE id = $credentialId
       AND project_id = $projectId
       AND owner_user_id = $ownerUserId
       AND secret_version = $expectedSecretVersion
       AND secret_fingerprint = $expectedFingerprint
       AND fingerprint_version = $expectedFingerprintVersion
       AND (last_validation_started_at IS NULL OR last_validation_started_at <= $probeStartedAt)
     RETURNING *;
     ```
     - **If `1` row updated:** Optionally append any missing keyring `credential_fingerprints` row (`ON CONFLICT (credential_id, fingerprint_version) DO NOTHING`), insert `audit_logs`, commit, return `200 { credential, validation }`.
     - **If `0` rows updated:** Re-query `(id, project_id, owner_user_id)`:
       - **Row missing (deleted mid-probe):** Discard stale result cleanly (zero inserts/updates), return `404 CREDENTIAL_NOT_FOUND`.
       - **Row present (`secret_version` or fingerprint changed — rotated mid-probe):** Discard stale result cleanly without touching current row, audit `credential.validation_stale_discarded` (zero secrets), return `409 STALE_VALIDATION_CONFLICT` with current `CredentialDto`.
       - **Row present (`secret_version` identical, newer probe already saved `last_validation_started_at > probeStartedAt`):** Discard slower older probe cleanly, return `409 STALE_VALIDATION_CONFLICT` with current `CredentialDto`.
3. **`POST /api/cp/projects/:projectId/credentials/:credentialId/rotate` (Rotate):**
   - *Request payload:* `{ apiKey, validateOnRotate?, expectedSecretVersion? }`.
   - *Short Tx #1 (`withTenantTx`):* Verify credential ownership, verify `expectedSecretVersion` if supplied (`409 CONCURRENT_MODIFICATION` if stale), capture `capturedSecretVersion = row.secret_version`, compute new key fingerprints across all keyring versions, check `credential_fingerprints` where `credential_id <> $credentialId` (`409 DUPLICATE_CREDENTIAL` if matching another credential in project+provider), **commit/close Tx #1**.
   - *External Call (Outside DB Tx):* If `validateOnRotate = true` and `provider.supportsValidation === true`, probe new `apiKey`.
   - *Short Tx #2 (`withTenantTx`):*
     1. Encrypt new secret with fresh random 256-bit DEK + current `keyVersion` + bound AAD `(projectId, credentialId, providerSlug)`.
     2. Conditional CAS `UPDATE provider_credentials` incrementing `secret_version = secret_version + 1`, resetting `validation_status = 'untested'` (or probe outcome when `validateOnRotate = true`), **never altering `status`**, guarded by `WHERE id = $credentialId AND project_id = $projectId AND owner_user_id = $ownerUserId AND secret_version = $capturedSecretVersion RETURNING *`.
     3. **If `0` rows updated:** Do **not** touch `credential_fingerprints`; inspect existence -> rollback & return `404 CREDENTIAL_NOT_FOUND` (if deleted) or `409 CONCURRENT_MODIFICATION` (if another concurrent rotation won).
     4. **If `1` row updated:** `DELETE FROM credential_fingerprints WHERE credential_id = $credentialId`, `INSERT` all new `[(v, fp_v)]` rows (SQLSTATE `23505` -> rollback & return `409 DUPLICATE_CREDENTIAL`), insert `audit_logs`, commit, return `200 { credential, validation? }`.

---

## 4. Envelope Encryption, SSRF Guard & Secret Handling

### Envelope Encryption (`packages/security/src/envelope.ts`)

- Built atop [`sealAes256Gcm`](../packages/security/src/crypto.ts) and [`openAes256Gcm`](../packages/security/src/crypto.ts):
  - **Secret AAD:** `nova:cred:v1:${projectId}:${credentialId}:${providerSlug}` (bound to pre-generated `credentialId`).
  - **DEK AAD:** `nova:dek:v1:${projectId}:${credentialId}:${providerSlug}:v${keyVersion}`.
  - Cross-row copy of `(encrypted_secret, wrapped_dek)` even inside the **same Project and same Provider** fails authentication because `credentialId` differs.
- **Strict Key Separation:** `MASTER_KEK_V1..Vn` wraps DEKs; `CREDENTIAL_FINGERPRINT_SECRET_V1..Vn` hashes fingerprints; neither shares key material with `API_KEY_PEPPER`, `SESSION_SECRET`, or `OAUTH_TX_SECRET`.

### SSRF, DNS Resolution, Redirect & Stream Caps (`packages/providers/src/urlGuard.ts`)

- **Fixed Official Provider Endpoints:** Zero user-supplied URLs or `baseUrlOverride` accepted anywhere in HTTP endpoints or `ProviderDriver` contracts.
- **Pre-Flight URL & DNS Guard (`assertSafeProviderUrl`):**
  1. Require `protocol === 'https:'`, empty `username`/`password`, port `''` or `'443'`.
  2. Enforce exact lowercase hostname allowlist (`generativelanguage.googleapis.com` for Gemini; trailing dots rejected).
  3. Reject raw IP literal hostnames (`net.isIP(hostname) !== 0`).
  4. Resolve A and AAAA DNS records (`dns.lookup(hostname, { all: true })` or injected `lookupFn` in unit tests) and verify **every** returned address against `isForbiddenIp(ip)`:
     - Reject IPv4: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.168.0.0/16`, `224.0.0.0/4`, `240.0.0.0/4`.
     - Reject IPv6: `::/128`, `::1/128`, `fc00::/7`, `fe80::/10`, `ff00::/8`, and unpack/validate **IPv4-mapped IPv6** (`::ffff:...`, both dotted-quad and hex-compressed notation such as `::ffff:7f00:1`).
- **Redirects Disabled:** Every `fetch` passes `redirect: 'manual'`. Any `3xx` status (`300–399`) or `response.type === 'opaqueredirect'` immediately aborts as `UPSTREAM_REDIRECT_BLOCKED` (`validation_status = 'error'`).
- **Streaming Byte Caps & Timeouts:**
  - Check `Content-Length > 1_048_576` immediately, **and** read `response.body` via `ReadableStream` chunk counter canceling the stream (`reader.cancel()`) and failing with `RESPONSE_TOO_LARGE` (`validation_status = 'error'`) as soon as accumulated bytes exceed `1_048_576` (1 MB) even for chunked/no-`Content-Length` responses.
  - Per-page `AbortSignal.timeout(8_000)`, overall paginated discovery deadline `15_000 ms`, max `10` pages.

### Secret Handling & Logging Guarantees

- Plaintext keys are never returned after submission, never stored/cached in Redis in Phase 2, and never held in open DB transactions.
- Frontend modals (`AddCredentialModal.tsx`, `RotateCredentialModal.tsx`) clear `apiKey` state in `finally` / `onClose` (`autoComplete="off"`).
- **Zero Raw Upstream Body / Header Logging:** Raw upstream response bodies, parsed provider JSON error objects, and request/response `Headers` objects are **never** logged via Pino, stored in `audit_logs`, or forwarded to API callers. Only mapped fixed codes/sanitized summaries (`AUTH_INVALID`, `PERMISSION_OR_CONFIG_ERROR`, `RATE_LIMITED`, `TIMEOUT`, `UPSTREAM_REDIRECT_BLOCKED`, `RESPONSE_TOO_LARGE`, `MALFORMED_UPSTREAM_RESPONSE`, `SSRF_BLOCKED`) are persisted in `last_validation_error`.

---

## 5. Gemini Validation, Pagination & Error Classification (`packages/providers`)

### Pagination & Model Discovery Protocol
- Endpoint: `GET https://generativelanguage.googleapis.com/v1beta/models?pageSize=100` (with `&pageToken=...`).
- Auth header: `x-goog-api-key: <apiKey>` (**never** query parameter).
- Loops `nextPageToken` up to `MAX_PAGES = 10` within the `15_000 ms` total discovery budget; extracts `modelId` (`name.replace(/^models\//, '')`), `displayName`, `supportedGenerationMethods`, `supportsGenerateContent: supportedGenerationMethods.includes('generateContent')`, `inputTokenLimit`, `outputTokenLimit`.
- Strict model matching requires exact `modelId` match and `supportsGenerateContent === true`.

### Gemini Error Classification Matrix

| Upstream Signal | Mapped Code | `validation_status` | Changes `status`? |
|---|---|---|---|
| HTTP `200 OK` with valid JSON `models[]` | `VALID` | `'valid'` | **No** |
| HTTP `401` | `AUTH_INVALID` | `'invalid'` | **No** |
| HTTP `400` or `403` with parsed `ErrorInfo.reason` in `['API_KEY_INVALID', 'API_KEY_EXPIRED']` (or exact conclusive invalid/expired key message) | `AUTH_INVALID` | `'invalid'` | **No** |
| HTTP `403` without conclusive invalid-key reason (including `SERVICE_DISABLED`, `API_KEY_SERVICE_BLOCKED`, referrer/IP restriction, billing/permission, ambiguous JSON, HTML, or empty body) | `PERMISSION_OR_CONFIG_ERROR` | `'error'` | **No** |
| HTTP `400` with malformed/ambiguous/non-key error body | `MALFORMED_OR_AMBIGUOUS_ERROR` | `'error'` | **No** |
| HTTP `429` (`RESOURCE_EXHAUSTED`) | `RATE_LIMITED` | `'error'` | **No** |
| HTTP `200 OK` with malformed JSON / missing `models[]` | `MALFORMED_UPSTREAM_RESPONSE` | `'error'` | **No** |
| Redirect (`3xx` / `opaqueredirect`) | `UPSTREAM_REDIRECT_BLOCKED` | `'error'` | **No** |
| Oversized response (`> 1 MB`), > 10 pages, DNS/IP SSRF block, `5xx`, Timeout, Network error | `RESPONSE_TOO_LARGE` / `SSRF_BLOCKED` / `TIMEOUT` / `UPSTREAM_UNAVAILABLE` | `'error'` | **No** |

---

## 6. Backend API & Frontend Contracts

### Control Plane API (`apps/control-plane`, prefix `/api/cp`)
All `/projects/:projectId/*` routes enforce `requireUserAuth`, `requireCsrf` on writes, `.strict()` Zod validation, UUID checks (`400`), and ownership scoping (`404` for missing/foreign resources).

- `GET /api/cp/public/providers` -> public catalog + `supportsValidation` + `adapterStatus`.
- `GET /api/cp/projects/:projectId/credentials` -> `{ credentials: CredentialDto[], quotaScopeWarnings }`
  - `CredentialDto`: `{ id, projectId, providerSlug, providerDisplayName, label, keyMask, quotaScopeTag, status: 'active' | 'disabled', validationStatus: 'untested' | 'valid' | 'invalid' | 'error', secretVersion, lastValidatedAt, lastValidationError, discoveredModels, assignedGroupIds, createdAt, updatedAt }`
- `POST /api/cp/projects/:projectId/credentials` -> `{ providerSlug, label, apiKey, quotaScopeTag?, validateOnSave? }` -> `201 { credential, validation? }` or `409 DUPLICATE_CREDENTIAL`.
- `PATCH /api/cp/projects/:projectId/credentials/:credentialId` -> `{ label?, status?: 'active' | 'disabled', quotaScopeTag? }` -> `200 { credential }`.
- `POST /api/cp/projects/:projectId/credentials/:credentialId/rotate` -> `{ apiKey, validateOnRotate?, expectedSecretVersion? }` -> `200 { credential, validation? }`, `409 CONCURRENT_MODIFICATION`, `409 DUPLICATE_CREDENTIAL`, or `404 NOT_FOUND`.
- `POST /api/cp/projects/:projectId/credentials/:credentialId/validate` -> `{}` -> `200 { credential, validation }`, `400 VALIDATION_UNSUPPORTED` (OpenAI/Groq), `409 STALE_VALIDATION_CONFLICT` (`{ error, currentCredential }` when rotated/superseded mid-probe), or `404 NOT_FOUND`.
- `DELETE /api/cp/projects/:projectId/credentials/:credentialId` -> `200 { ok: true }`.
- Full Group & Assignment CRUD (`/groups`, `/groups/:groupId`, `/groups/:groupId/credentials...`).

### Frontend (`apps/dashboard`)
- Refactor [`apps/dashboard/src/pages/app/ProjectDetailPage.tsx`](../apps/dashboard/src/pages/app/ProjectDetailPage.tsx) into 3 tabs: `NOVA API Keys`, `API Groups`, `Provider Credentials`.
- UI sends `expectedSecretVersion: credential.secretVersion` from `RotateCredentialModal.tsx` and surfaces friendly refresh recovery on `409 STALE_VALIDATION_CONFLICT` or `409 CONCURRENT_MODIFICATION`.
- Independent controls for `status` (**Active** / **Disabled**) and `validationStatus` (**Untested** / **Valid (`N` models)** / **Invalid Key** / **Check Error**), plus **Planned (Phase 3)** badge for OpenAI/Groq validation.

```text
docs/phase-2-plan.md
packages/providers/ (package.json, tsconfig.json, src/{index,types,registry,urlGuard,drivers/{gemini,openai,groq}}.ts)
packages/security/src/{envelope,fingerprint,sanitize}.ts
packages/database/
  migrations/0004_phase2_groups_credentials.sql
  src/schema/{providers,model_registry,api_groups,provider_credentials,credential_fingerprints,group_credentials,routing_policies}.ts
  src/repositories/{providers,credentials,groups}.repository.ts
  src/jobs/backfillFingerprints.ts
apps/control-plane/src/routes/{providers,credentials,groups}.routes.ts
apps/dashboard/src/components/projects/{NovaKeysTab,GroupsTab,CredentialsTab,CreateGroupModal,AddCredentialModal,RotateCredentialModal}.tsx
tests/{unit/{envelope,fingerprint_keyring,providers}.test.ts,integration/groups_credentials.test.ts,e2e/groups_credentials_flow.spec.ts}
```

---

## 7. Git Baseline Procedure (To Execute Only Upon Approval)

1. `git init -b main` and `git status`
2. `git add .` followed by `git diff --cached --name-only` and `git diff --cached .env.example` — inspect every staged file path and verify `.env` is absent, zero private keys are staged, and `.env.example` holds placeholder values only.
3. `git commit -m "chore: Phase 1 verified baseline (foundation, guest-first auth, projects, RLS)"`
4. `git checkout -b feat/phase-2-groups-credentials`

---

## 8. Updated Security & Test Acceptance Criteria

### Unit Tests (`tests/unit/envelope.test.ts`, `tests/unit/fingerprint_keyring.test.ts`, `tests/unit/providers.test.ts`)
- **Envelope Encryption & Tampering Matrix:** Valid encrypt/decrypt; tampered `projectId`, `credentialId`, `providerSlug`, `encryptedSecret`, or `wrappedDek` rejected; **cross-row copy within SAME `projectId` and `providerSlug`** rejected due to `credentialId` AAD binding; KEK version rotation (`v1 -> v2`).
- **Fingerprint Keyring Separation & Multi-Version Computation:** Distinct `CREDENTIAL_FINGERPRINT_SECRET_V1..Vn` from `MASTER_KEK`/`API_KEY_PEPPER`; computes HMAC pairs for all active keyring versions; same key in different projects or providers produces distinct fingerprints.
- **URL Guard, DNS Resolution & Redirect Prevention:**
  - Non-`https:`, userinfo URLs, non-allowlisted hostnames (`evil.com`, `generativelanguage.googleapis.com.evil.com`), and IP literals rejected.
  - Mocked DNS `lookupFn` returning `127.0.0.1`, `10.0.0.1`, `172.16.5.4`, `192.168.1.1`, `169.254.169.254`, `100.64.0.1`, `0.0.0.0`, `::1`, `fc00::1`, `fe80::1`, `::ffff:127.0.0.1`, and `::ffff:169.254.169.254` all rejected pre-flight with `SSRF_BLOCKED`.
  - HTTP `301`/`302`/`307`/`308` or `opaqueredirect` immediately aborted with `UPSTREAM_REDIRECT_BLOCKED` without following redirects or forwarding `x-goog-api-key`.
- **Stream Size, Timeout, Pagination & Error Classification:**
  - Chunked stream exceeding `1_048_576` bytes (without `Content-Length`) cancels reader and classifies as `RESPONSE_TOO_LARGE` (`'error'`).
  - Per-page timeout (`8s`), total discovery budget timeout (`15s`), and `> 10` pages loop cap all classify cleanly as `'error'`.
  - Multi-page `nextPageToken` fetches & `supportedGenerationMethods` (`generateContent`) extraction pass.
  - Malformed JSON (`{bad`), HTML (`<html>403</html>`), empty bodies on `200`/`400`/`403`/`500`, and ambiguous `403`s (`SERVICE_DISABLED`, IP/referrer block) NEVER classify as `'invalid'` — only `'error'`. Only `401` and conclusive `API_KEY_INVALID` / `API_KEY_EXPIRED` set `'invalid'`.
  - Logger spy / error-object assertions prove **zero raw upstream response bodies or request/response headers** appear in thrown errors, returned summaries, or log records.

### Integration & Concurrency Tests (`tests/integration/groups_credentials.test.ts`)
- **Fingerprint Rotation Duplicate Matrix:**
  - Create Cred 1 with `V1` current -> rotate env config to `V2` current (retaining `V1` in keyring) -> `POST /credentials` with same key returns `409 DUPLICATE_CREDENTIAL` cleanly!
  - Same key under a different Project or different Provider succeeds (`201`).
  - Concurrent duplicate `POST /credentials` requests race into Tx #2 -> exactly 1 creates `201`, second fails SQLSTATE `23505` -> `409 DUPLICATE_CREDENTIAL`.
  - Explicit backfill populates `v2` rows for legacy `v1` credentials; readiness check passes (`0` unmigrated rows); retiring `V1` + pruning `fingerprint_version = 1` keeps `v2` duplicate protection intact.
- **Validation, Rotation & Deletion Concurrency Races (Deferred Probe Barrier):**
  - *Validation vs. Rotation Race:* Pause `POST /validate` at mock probe -> execute `POST /rotate` (`secret_version 1 -> 2`) -> release probe returning `'invalid'` or `'valid'` -> `POST /validate` returns `409 STALE_VALIDATION_CONFLICT`, discards stale probe result, and DB retains version `2`'s secret, mask, and `'untested'` (or v2's probe) state.
  - *Concurrent Rotations Race:* Run overlapping `POST /rotate` requests targeting `secret_version = 1` -> exactly one succeeds (`secret_version = 2`) and the concurrent loser returns `409 CONCURRENT_MODIFICATION` with `credential_fingerprints` remaining consistent with the winner.
  - *Deletion During Validation Race:* Pause `POST /validate` -> execute `DELETE /credentials/:id` -> release probe -> returns `404 CREDENTIAL_NOT_FOUND` with zero zombie rows created.
  - *User `status` Preservation:* User toggles `status = 'disabled'` while `POST /validate` or `POST /rotate` is in flight -> after completion, `status` remains `'disabled'`.
- **Non-Blocking DB Proof, Auth & RLS:** Probe never runs inside `withTenantTx`; Guest `401`, CSRF `403`, cross-user IDOR `404`, `FORCE RLS` via `withTenantTx`/`withGuestRlsTx`, `nova_cp_runtime` blocked outside `withTenantTx`, `nova_gw_runtime` denied Phase 2 tables.

### E2E & Release Gate
- `tests/e2e/groups_credentials_flow.spec.ts` exercises add Gemini credential, mask-only UI, mixed/same-provider Group management, independent Active/Disabled vs Valid/Invalid/Error badges, rotation, and Group deletion.
- Full release gate passes after final edit with zero skipped security assertions: `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm test:integration`, `pnpm test:e2e`.
