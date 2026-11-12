# NOVA AI API HUB

Intelligent multi-provider AI API gateway, health-scoring router, and management platform.

## Workspace Architecture (Phase 1)

- `apps/dashboard`: React + Vite + TypeScript + Tailwind CSS Guest-First UI (Vercel-ready)
- `apps/control-plane`: Express + TypeScript management API (Google OIDC, HttpOnly sessions, Projects, NOVA Project API Keys)
- `apps/gateway`: Express + TypeScript Data Plane Gateway (`/v1/health`, `/v1/auth-check`, NOVA Key Auth independent of browser sessions)
- `packages/database`: PostgreSQL + Drizzle ORM schemas, SQL migrations, least-privilege role guards, and PostgreSQL Row-Level Security (`withTenantTx`)
- `packages/security`: CSPRNG key generation, HMAC-SHA256 verification, AES-256-GCM sealing, Google OIDC PKCE & JWKS verification
- `packages/redis`: `ioredis` client, session cache, NOVA API key cache, and debounced touch tracking
- `packages/observability`: Structured Pino logging with automatic secret/header redaction

## Database Role Hierarchy

- `nova_owner` (`DATABASE_URL` / `DATABASE_MIGRATION_URL`): Schema/migration owner used exclusively by `pnpm db:migrate`.
- `nova_cp_runtime` (`CONTROL_PLANE_DATABASE_URL`): Non-superuser `NOINHERIT NOBYPASSRLS` role used by Control Plane. Cannot read/write tenant tables directly outside `withTenantTx`; holds `EXECUTE` only on `nova_auth_*` routines and membership in `nova_app`.
- `nova_app` (`NOLOGIN NOBYPASSRLS`): Tenant-scoped role activated inside `withTenantTx` (`SET LOCAL ROLE nova_app` + transaction-local `app.current_user_id`), strictly enforced by `FORCE ROW LEVEL SECURITY`.
- `nova_gw_runtime` (`GATEWAY_DATABASE_URL`): Non-superuser `NOINHERIT NOBYPASSRLS` role used by Gateway. Zero table grants; holds `EXECUTE` only on `nova_gateway_*` routines.

## Local Development Setup

1. Copy environment configuration:
   ```bash
   cp .env.example .env
   ```
   *(All backend apps and `pnpm db:migrate` load the workspace `.env` automatically without overriding shell-injected environment variables.)*
2. Start PostgreSQL 16 and Redis 7 (using Docker or your PostgreSQL/Redis instance):
   ```bash
   docker compose -f infrastructure/docker/docker-compose.yml up -d
   ```
3. Install dependencies and build:
   ```bash
   pnpm install
   pnpm build
   ```
4. Apply database migrations (including Row-Level Security and role hardening):
   ```bash
   pnpm db:migrate
   ```
5. Start services in separate terminals:
   ```bash
   pnpm dev:control-plane
   pnpm dev:gateway
   pnpm dev:dashboard
   ```

## Running Tests

- Unit tests: `pnpm test:unit`
- Integration & RLS tenant-isolation tests (uses `TEST_DATABASE_URL` / `TEST_REDIS_URL` if set, or in-process PostgreSQL via PGlite + `InMemoryRedisClient`): `pnpm test:integration`
- End-to-end Guest-First browser flow: `pnpm test:e2e`
