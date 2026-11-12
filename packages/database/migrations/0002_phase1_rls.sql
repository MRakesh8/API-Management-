-- Phase 1 Multi-Tenant Row-Level Security (RLS) & Scoped Security Definer Auth Routines

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_app') THEN
    CREATE ROLE nova_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOLOGIN NOBYPASSRLS;
  END IF;
  BEGIN
    EXECUTE format('GRANT nova_app TO %I', current_user);
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;

GRANT USAGE ON SCHEMA public TO nova_app;
GRANT SELECT, UPDATE ON users TO nova_app;
GRANT SELECT ON oauth_accounts TO nova_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions TO nova_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON projects TO nova_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON project_api_keys TO nova_app;
GRANT SELECT, INSERT ON audit_logs TO nova_app;
GRANT USAGE, SELECT ON SEQUENCE audit_logs_id_seq TO nova_app;

-- Enable and force RLS across all tenant-scoped tables
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

ALTER TABLE oauth_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE oauth_accounts FORCE ROW LEVEL SECURITY;

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;

ALTER TABLE project_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_api_keys FORCE ROW LEVEL SECURITY;

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_self_isolation ON users;
CREATE POLICY users_self_isolation ON users
  USING (id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

DROP POLICY IF EXISTS oauth_accounts_owner_isolation ON oauth_accounts;
CREATE POLICY oauth_accounts_owner_isolation ON oauth_accounts
  USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

DROP POLICY IF EXISTS sessions_owner_isolation ON sessions;
CREATE POLICY sessions_owner_isolation ON sessions
  USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

DROP POLICY IF EXISTS projects_owner_isolation ON projects;
CREATE POLICY projects_owner_isolation ON projects
  USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

DROP POLICY IF EXISTS project_api_keys_owner_isolation ON project_api_keys;
CREATE POLICY project_api_keys_owner_isolation ON project_api_keys
  USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

DROP POLICY IF EXISTS audit_logs_actor_isolation ON audit_logs;
CREATE POLICY audit_logs_actor_isolation ON audit_logs
  USING (actor_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (actor_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

-- Narrow SECURITY DEFINER function for Google OIDC login/signup + session creation
CREATE OR REPLACE FUNCTION nova_auth_upsert_google_user(
  p_provider text,
  p_subject text,
  p_email text,
  p_display_name text,
  p_avatar_url text,
  p_session_token_hash text,
  p_csrf_secret_hash text,
  p_user_agent_hash text,
  p_ip_prefix text,
  p_expires_at timestamptz
)
RETURNS TABLE (
  user_id uuid,
  session_id uuid,
  email text,
  display_name text,
  avatar_url text,
  user_status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_session_id uuid;
  v_email text;
  v_display_name text;
  v_avatar_url text;
  v_status text;
BEGIN
  SELECT oa.user_id INTO v_user_id
  FROM oauth_accounts oa
  WHERE oa.provider = p_provider AND oa.provider_subject = p_subject;

  IF v_user_id IS NULL THEN
    INSERT INTO users (email, display_name, avatar_url)
    VALUES (lower(p_email), p_display_name, p_avatar_url)
    RETURNING users.id INTO v_user_id;

    INSERT INTO oauth_accounts (user_id, provider, provider_subject, email_at_provider)
    VALUES (v_user_id, p_provider, p_subject, lower(p_email));
  ELSE
    UPDATE users
    SET
      email = lower(p_email),
      display_name = p_display_name,
      avatar_url = p_avatar_url,
      updated_at = now()
    WHERE users.id = v_user_id;

    UPDATE oauth_accounts
    SET
      email_at_provider = lower(p_email),
      last_login_at = now()
    WHERE oauth_accounts.provider = p_provider
      AND oauth_accounts.provider_subject = p_subject;
  END IF;

  SELECT u.email, u.display_name, u.avatar_url, u.status
  INTO v_email, v_display_name, v_avatar_url, v_status
  FROM users u
  WHERE u.id = v_user_id;

  IF v_status <> 'active' THEN
    RAISE EXCEPTION 'USER_SUSPENDED';
  END IF;

  INSERT INTO sessions (
    user_id,
    session_token_hash,
    csrf_secret_hash,
    user_agent_hash,
    ip_prefix,
    expires_at
  )
  VALUES (
    v_user_id,
    p_session_token_hash,
    p_csrf_secret_hash,
    p_user_agent_hash,
    p_ip_prefix,
    p_expires_at
  )
  RETURNING sessions.id INTO v_session_id;

  INSERT INTO audit_logs (actor_user_id, action, resource_type, resource_id, ip_prefix, user_agent_hash)
  VALUES (v_user_id, 'auth.google_login', 'session', v_session_id::text, p_ip_prefix, p_user_agent_hash);

  RETURN QUERY SELECT v_user_id, v_session_id, v_email, v_display_name, v_avatar_url, v_status;
END;
$$;

-- Narrow SECURITY DEFINER function for session cookie lookup by hashed token
CREATE OR REPLACE FUNCTION nova_auth_lookup_session(p_session_token_hash text)
RETURNS TABLE (
  session_id uuid,
  user_id uuid,
  email text,
  display_name text,
  avatar_url text,
  csrf_secret_hash text,
  expires_at timestamptz,
  revoked_at timestamptz,
  user_status text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    s.id AS session_id,
    s.user_id,
    u.email,
    u.display_name,
    u.avatar_url,
    s.csrf_secret_hash,
    s.expires_at,
    s.revoked_at,
    u.status AS user_status
  FROM sessions s
  JOIN users u ON u.id = s.user_id
  WHERE s.session_token_hash = p_session_token_hash
  LIMIT 1;
$$;

-- Narrow SECURITY DEFINER function for Data Plane Gateway NOVA Project API Key verification
CREATE OR REPLACE FUNCTION nova_gateway_lookup_project_key(p_key_hash text)
RETURNS TABLE (
  key_id uuid,
  project_id uuid,
  owner_user_id uuid,
  key_status text,
  key_expires_at timestamptz,
  revoked_at timestamptz,
  rpm_override integer,
  project_status text,
  project_rpm_limit integer
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    k.id AS key_id,
    k.project_id,
    k.owner_user_id,
    k.status AS key_status,
    k.expires_at AS key_expires_at,
    k.revoked_at,
    k.rpm_override,
    p.status AS project_status,
    p.rpm_limit AS project_rpm_limit
  FROM project_api_keys k
  JOIN projects p ON p.id = k.project_id AND p.owner_user_id = k.owner_user_id
  WHERE k.key_hash = p_key_hash
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION nova_gateway_touch_project_key(p_key_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE project_api_keys SET last_used_at = now() WHERE id = p_key_id;
$$;

GRANT EXECUTE ON FUNCTION nova_auth_upsert_google_user(text, text, text, text, text, text, text, text, text, timestamptz) TO nova_app;
GRANT EXECUTE ON FUNCTION nova_auth_lookup_session(text) TO nova_app;
GRANT EXECUTE ON FUNCTION nova_gateway_lookup_project_key(text) TO nova_app;
GRANT EXECUTE ON FUNCTION nova_gateway_touch_project_key(uuid) TO nova_app;
