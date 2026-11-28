# NOVA AI API HUB — Phase 4: Provider Health Monitoring Implementation Plan

## 1. Objectives & Overview
Implement automated, reliable, and secure Provider Health Monitoring building on Phase 1–3 foundation:
- Classify provider credentials into deterministic health states: `healthy`, `degraded`, `unhealthy`, `unknown`, `disabled`.
- Actively check upstream AI providers (Google Gemini, OpenAI, Groq) with SSRF and timeout protection.
- Support background scheduled checks with exponential backoff on failure and Redis-based duplicate-check prevention.
- Passively update health state via real-time AI Gateway requests.
- Prevent routing to clearly `unhealthy` credentials in Gateway while preserving Phase 1–3 routing policies.
- Provide secure Control Plane APIs for health summaries, status, history, and manual checks.
- Deliver beginner-friendly UI with health badges, latency indicators, check-now actions, and history drawers in the Dashboard.

## 2. Health State Transition Rules
| Current State | Event | Next State | Actions |
|---|---|---|---|
| Any | Credential `status = 'disabled'` | `disabled` | Excluded from scheduled probes and routing |
| Any (active) | Probe/Request succeeds (HTTP 200) | `healthy` (or `degraded` if latency > 4000ms) | `consecutive_failure_count = 0`, `last_healthy_at = now()` |
| Any (active) | Rate limit (HTTP 429) | `degraded` | Back off next probe; failure count incremented |
| Any (active) | High latency (> 4000ms) on success | `degraded` | Flagged as degraded performance |
| Any (active) | 1–2 consecutive transient failures (5xx / timeout / network) | `degraded` | Alerting state, back off scheduled probe |
| Any (active) | Auth failure / Invalid key (HTTP 401 / 403) | `unhealthy` | Immediate lockout; excluded from gateway routing |
| Degraded (active)| 3 or more consecutive failures | `unhealthy` | Excluded from gateway routing |
| Unhealthy (active)| Successful manual check or recovery probe | `healthy` | Failure count reset to 0; restored to routing pool |
| Unhealthy (active)| Secret rotated | `unknown` (or `healthy` on validate) | Reset on credential rotation |

## 3. Database Architecture (Migration `0006_phase4_provider_health.sql`)
1. Add columns to `provider_credentials`:
   - `health_status text NOT NULL DEFAULT 'unknown'`
   - `last_health_checked_at timestamptz`
   - `last_healthy_at timestamptz`
   - `consecutive_failure_count integer NOT NULL DEFAULT 0`
   - `last_failure_reason text`
   - `last_failure_classification text`
   - `health_latency_ms integer`
2. Create `credential_health_checks` table with tenant isolation, foreign keys, and indexes on `(credential_id, created_at DESC)` and `(project_id, created_at DESC)`.
3. Row-Level Security enabled and forced for tenant isolation.
4. Least-privilege grants to `nova_app` and `nova_gw_runtime`.
5. Update `nova_gateway_select_eligible_credential` function to exclude `unhealthy` credentials and prefer `healthy` > `unknown` > `degraded`.
6. Update `nova_gateway_record_request` function to passively update health metrics on gateway completions.

## 4. Provider Health Probes
- `GeminiProviderDriver.checkHealth`: Lightweight ping `GET /v1beta/models?pageSize=1`.
- `OpenAiProviderDriver.checkHealth`: Lightweight ping `GET /v1/models`.
- `GroqProviderDriver.checkHealth`: Lightweight ping `GET /openai/v1/models`.
- SSRF prevention via `assertSafeProviderUrl`.
- AbortSignal timeout protection (default 8s).

## 5. Background Scheduler & Redis Caching
- Configurable interval runner in Control Plane with distributed lock (`SETNX nova:health:scheduler:lock`).
- Per-credential concurrency lock (`SETNX nova:health:lock:<credId>`).
- Exponential backoff: `interval * 2^(min(failures, 4))`.
- Redis caching for credential health (`nova:health:cred:<credId>`).

## 6. Control Plane API
- `GET /api/cp/projects/:projectId/health/summary`
- `GET /api/cp/projects/:projectId/credentials/:credentialId/health`
- `GET /api/cp/projects/:projectId/credentials/:credentialId/health/history`
- `POST /api/cp/projects/:projectId/credentials/:credentialId/health/check`

## 7. Dashboard UI
- Status badges with distinct visual treatments (`Healthy`, `Degraded`, `Unhealthy`, `Unknown`, `Disabled`).
- Project Details Credentials Tab: Health column, Check Now button, View History modal.
- Overview Page: Health summary cards and metrics.
- Simple Mode beginner hints.

## 8. Testing Matrix
- Unit tests: Health transitions, classification logic, drivers, backoff calculations.
- Integration tests: Database migrations, RLS tenant isolation, API endpoints, rate limiting, duplicate check prevention, gateway exclusion of unhealthy credentials, recovery.
