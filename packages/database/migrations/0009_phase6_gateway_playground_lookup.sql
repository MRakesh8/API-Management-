-- Phase 6 Gateway Playground Token Lookup Hardening
-- Allows nova_gw_runtime to verify project/user active status for signed playground tokens
-- without granting direct table SELECT access on projects or users.

CREATE OR REPLACE FUNCTION nova_gateway_lookup_project_status(p_project_id uuid)
RETURNS TABLE (
  project_id uuid,
  project_status text,
  project_rpm_limit integer,
  user_status text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p.id AS project_id,
    p.status AS project_status,
    p.rpm_limit AS project_rpm_limit,
    u.status AS user_status
  FROM projects p
  JOIN users u ON u.id = p.owner_user_id
  WHERE p.id = p_project_id
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION nova_gateway_lookup_project_status(uuid)
  FROM PUBLIC, nova_app, nova_cp_runtime, nova_gw_runtime;

GRANT EXECUTE ON FUNCTION nova_gateway_lookup_project_status(uuid)
  TO nova_gw_runtime;
