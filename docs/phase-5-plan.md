# Phase 5 Implementation Plan — Intelligent Routing & Failover

## 1. Decision Gate & Dependency Verification
- **Phase 4 Verification Verdict:** `PASS WITH CONDITIONS`.
- **Condition Analysis:** The remaining condition was 4 unused imports in ESLint (`OverviewPage.tsx`, `health.repository.ts`, and `provider_health_monitoring.test.ts`).
- **Remediation & Decision:** The 4 unused imports have been removed and verified via `npx eslint .` (0 errors). The condition had zero impact on routing safety, database integrity, or security. **Decision:** PROCEED with Phase 5 implementation.

---

## 2. Architecture & Components

```
                ┌─────────────────────────────────────────────────────────┐
                │                     Inbound Request                     │
                └────────────────────────────┬────────────────────────────┘
                                             │
                                  [API Key Authentication]
                                             │
                                  [Model Resolution]
                                             │
                        ┌────────────────────▼────────────────────┐
                        │      Intelligent Routing Engine         │
                        │    (selectEligibleCredentialsPool)      │
                        └────────────────────┬────────────────────┘
                                             │
                ┌────────────────────────────┼────────────────────────────┐
                ▼                            ▼                            ▼
        Explicit API Group             Active Groups               Project Vault
       (priority_tier, weight)      (priority_tier, weight)          (health)
                │                            │                            │
                └────────────────────────────┼────────────────────────────┘
                                             │ Filter out:
                                             │ - unhealthy / disabled
                                             │ - excluded candidate IDs
                                             │ Prioritize:
                                             │ - healthy > unknown > degraded
                                             │ - health_latency_ms
                                             ▼
                               ┌───────────────────────────┐
                               │ Ordered Candidates Pool   │
                               │ [Candidate 1, 2, 3...]    │
                               └─────────────┬─────────────┘
                                             │
                     ┌───────────────────────▼───────────────────────┐
                     │          Circuit Breaker Check (Redis)        │
                     │    Closed / Half-Open Probe / Open Cooldown   │
                     └───────────────────────┬───────────────────────┘
                                             │
                    ┌────────────────────────┴────────────────────────┐
                    │                                                 │
          Candidate 1 OK                                    Candidate 1 Trips CB
                    │                                                 │
          [Execute via Adapter]                             Failover to Candidate 2
                    │
        ┌───────────┴───────────┐
        │                       │
     Success             Failure Detected
        │                       │
 [Record Metrics]        [Classify Failure]
 [Reset CB]              ├── Non-Retryable (400, 401, 404, Client Abort) ──> Return Client Error
 [Return 200]            └── Retryable (5xx, 429, Timeout, Network Error)
                                │
                                ├── Headers Already Sent? ──> Terminate Stream
                                └── Headers Not Sent & Attempts < Max?
                                      ├── Increment CB Failures
                                      └── Failover to Candidate 2 (Retry Loop)
```

---

## 3. Database Schema & Migration (`0007_phase5_intelligent_routing.sql`)

1. **`api_groups` Extensions:**
   - `routing_strategy text NOT NULL DEFAULT 'health_priority' CHECK (routing_strategy IN ('health_priority', 'weighted', 'latency_optimized'))`
   - `failover_enabled boolean NOT NULL DEFAULT true`
   - `max_failover_attempts integer NOT NULL DEFAULT 3 CHECK (max_failover_attempts BETWEEN 1 AND 5)`
   - `circuit_breaker_enabled boolean NOT NULL DEFAULT true`
2. **`gateway_requests` Observability Extensions:**
   - `retry_count integer NOT NULL DEFAULT 0`
   - `failover_reason text`
   - `circuit_breaker_status text`
   - `attempted_credentials text[]`
3. **Stored Procedure: `nova_gateway_select_eligible_credentials_pool`:**
   - Accepts `(p_project_id uuid, p_provider_slug text, p_group_id uuid DEFAULT NULL, p_limit integer DEFAULT 5, p_exclude_ids uuid[] DEFAULT ARRAY[]::uuid[])`.
   - Returns full candidate rows ordered by:
     - Group `priority_tier ASC`
     - Health status (`healthy` > `unknown` > `degraded`)
     - Credential `weight DESC`
     - Health latency `health_latency_ms ASC NULLS LAST`
     - `created_at DESC`
   - Excludes `pc.status != 'active'`, `pc.validation_status = 'invalid'`, `pc.health_status = 'unhealthy'`, and `pc.id = ANY(p_exclude_ids)`.
   - SECURITY DEFINER with fixed search path. Granted to `nova_app`, `nova_gw_runtime`.

---

## 4. Circuit Breaker Engine (`packages/redis`)
- Redis keys:
  - `nova:cb:<target>:fails`: sliding failure counter (60s TTL).
  - `nova:cb:<target>:status`: `'open'` with cooldown TTL (30s).
  - `nova:cb:<target>:halfopen_lock`: single-trial mutex (15s).
- States:
  - `closed`: normal operation.
  - `open`: rejects candidate when $\ge 3$ consecutive failures occur in 60s window.
  - `half-open`: trial probe after 30s cooldown. If trial succeeds $\rightarrow$ resets to `closed`. If trial fails $\rightarrow$ resets cooldown to `open`.
- Graceful fail-open on Redis disconnection.

---

## 5. Gateway Pipeline Integration (`apps/gateway`)
1. Create `apps/gateway/src/pipeline/routingEngine.ts`:
   - `selectCandidatePool`: retrieves eligible credentials pool and group routing configuration.
   - `executeWithFailover`: orchestrates candidate trials, circuit breaker checks, error classification, streaming guard, and fallback execution.
2. Update `chat.routes.ts` and `gemini.routes.ts` to use `executeWithFailover`.
3. Support `x-nova-group` header, query param `group`, and explicit model routing prefixes (`openai/...`, `groq/...`, `gemini/...`).

---

## 6. Dashboard & Control Plane API (`apps/control-plane`, `apps/dashboard`)
1. Update `createGroupBodySchema` and `updateGroupBodySchema` to accept routing & failover options.
2. Update `apiGroups.repository.ts` DTO and database queries.
3. Update `CreateGroupModal.tsx` and `ProjectDetailPage.tsx` in Dashboard UI to expose routing strategy, failover toggle, max attempts, and circuit breaker settings with beginner-friendly help text.

---

## 7. Verification & Testing
- Unit tests: Routing priority, candidate exclusion, retryable error classifier, circuit breaker state machine, streaming abort guard.
- Integration tests: End-to-end failover upon upstream 500/timeout, rate limit failover, non-retryable 400/401 fast failure, circuit breaker tripping and half-open recovery, multi-tenant isolation, regression of Phase 1-4 tests.
