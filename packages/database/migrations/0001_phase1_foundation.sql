-- Phase 1 Foundation Schema: Users, Google OAuth Accounts, Sessions, Projects, NOVA API Keys, Audit Logs

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  avatar_url text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  password_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS oauth_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google')),
  provider_subject text NOT NULL,
  email_at_provider text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oauth_accounts_provider_subject_uidx UNIQUE (provider, provider_subject)
);

CREATE INDEX IF NOT EXISTS oauth_accounts_user_id_idx ON oauth_accounts (user_id);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_token_hash text NOT NULL UNIQUE,
  csrf_secret_hash text NOT NULL,
  user_agent_hash text,
  ip_prefix text,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sessions_user_active_idx ON sessions (user_id, revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text NOT NULL,
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  rpm_limit integer NOT NULL DEFAULT 60 CHECK (rpm_limit > 0 AND rpm_limit <= 100000),
  monthly_request_limit integer CHECK (monthly_request_limit IS NULL OR monthly_request_limit > 0),
  settings_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT projects_owner_slug_uidx UNIQUE (owner_user_id, slug),
  CONSTRAINT projects_id_owner_uniq UNIQUE (id, owner_user_id)
);

CREATE INDEX IF NOT EXISTS projects_owner_status_idx ON projects (owner_user_id, status);

CREATE TABLE IF NOT EXISTS project_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  name text NOT NULL,
  key_prefix text NOT NULL,
  key_last4 text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  rpm_override integer CHECK (rpm_override IS NULL OR rpm_override > 0),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_api_keys_project_owner_fk
    FOREIGN KEY (project_id, owner_user_id)
    REFERENCES projects (id, owner_user_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS project_api_keys_project_status_idx
  ON project_api_keys (project_id, status, revoked_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id bigserial PRIMARY KEY,
  actor_user_id uuid,
  project_id uuid,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_prefix text,
  user_agent_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_actor_created_idx ON audit_logs (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_project_created_idx ON audit_logs (project_id, created_at DESC);
