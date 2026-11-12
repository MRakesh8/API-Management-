-- Phase 1 Security Remediation: Least-Privilege Runtime Roles, Strict SECURITY DEFINER Grants,
-- and Gateway User-Status Enforcement (Forward-Only Migration)

-- 1. Create dedicated non-superuser runtime roles for Control Plane and Gateway
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_cp_runtime') THEN
    CREATE ROLE nova_cp_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT LOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_gw_runtime') THEN
    CREATE ROLE nova_gw_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT LOGIN NOBYPASSRLS;
  END IF;
END $$;

-- Ensure nova_cp_runtime can drop into tenant-scoped nova_app inside withTenantTx,
-- while keeping NOINHERIT so queries outside withTenantTx have no direct table access.
GRANT nova_app TO nova_cp_runtime;
GRANT USAGE ON SCHEMA public TO nova_cp_runtime;
GRANT USAGE ON SCHEMA public TO nova_gw_runtime;

-- Explicitly ensure runtime connection roles hold zero direct table permissions
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM nova_cp_runtime, nova_gw_runtime;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM nova_cp_runtime, nova_gw_runtime;

-- 2. Harden nova_gateway_lookup_project_key:
--    - Remove unnecessary owner_user_id from return signature
--    - Include users.status so suspended/inactive user accounts cannot use Gateway keys
DROP FUNCTION IF EXISTS nova_gateway_lookup_project_key(text);

CREATE FUNCTION nova_gateway_lookup_project_key(p_key_hash text)
RETURNS TABLE (
  key_id uuid,
  project_id uuid,
  key_status text,
  key_expires_at timestamptz,
  revoked_at timestamptz,
  rpm_override integer,
  project_status text,
  project_rpm_limit integer,
  user_status text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    k.id AS key_id,
    k.project_id,
    k.status AS key_status,
    k.expires_at AS key_expires_at,
    k.revoked_at,
    k.rpm_override,
    p.status AS project_status,
    p.rpm_limit AS project_rpm_limit,
    u.status AS user_status
  FROM project_api_keys k
  JOIN projects p ON p.id = k.project_id AND p.owner_user_id = k.owner_user_id
  JOIN users u ON u.id = p.owner_user_id
  WHERE k.key_hash = p_key_hash
  LIMIT 1;
$$;

-- 3. Revoke default PUBLIC execution and broad nova_app execution on ALL SECURITY DEFINER functions
REVOKE ALL ON FUNCTION nova_auth_upsert_google_user(text, text, text, text, text, text, text, text, text, timestamptz)
  FROM PUBLIC, nova_app, nova_cp_runtime, nova_gw_runtime;
REVOKE ALL ON FUNCTION nova_auth_lookup_session(text)
  FROM PUBLIC, nova_app, nova_cp_runtime, nova_gw_runtime;
REVOKE ALL ON FUNCTION nova_gateway_lookup_project_key(text)
  FROM PUBLIC, nova_app, nova_cp_runtime, nova_gw_runtime;
REVOKE ALL ON FUNCTION nova_gateway_touch_project_key(uuid)
  FROM PUBLIC, nova_app, nova_cp_runtime, nova_gw_runtime;

-- 4. Grant EXECUTE strictly to the exact runtime service role requiring each routine
GRANT EXECUTE ON FUNCTION nova_auth_upsert_google_user(text, text, text, text, text, text, text, text, text, timestamptz)
  TO nova_cp_runtime;
GRANT EXECUTE ON FUNCTION nova_auth_lookup_session(text)
  TO nova_cp_runtime;
GRANT EXECUTE ON FUNCTION nova_gateway_lookup_project_key(text)
  TO nova_gw_runtime;
GRANT EXECUTE ON FUNCTION nova_gateway_touch_project_key(uuid)
  TO nova_gw_runtime;
