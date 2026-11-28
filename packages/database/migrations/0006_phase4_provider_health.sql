-- Phase 4 Provider Health Monitoring Schema & RLS

-- 1. Extend provider_credentials with Health Monitoring Columns
ALTER TABLE provider_credentials
  ADD COLUMN IF NOT EXISTS health_status text NOT NULL DEFAULT 'unknown'
    CHECK (health_status IN ('healthy', 'degraded', 'unhealthy', 'unknown', 'disabled')),
  ADD COLUMN IF NOT EXISTS last_health_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_healthy_at timestamptz,
  ADD COLUMN IF NOT EXISTS consecutive_failure_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_failure_reason text,
  ADD COLUMN IF NOT EXISTS last_failure_classification text
    CHECK (last_failure_classification IS NULL OR last_failure_classification IN ('auth_failure', 'invalid_key', 'rate_limit', 'provider_outage', 'network_failure', 'timeout', 'unknown')),
  ADD COLUMN IF NOT EXISTS health_latency_ms integer;

CREATE INDEX IF NOT EXISTS provider_credentials_project_health_idx
  ON provider_credentials (project_id, health_status);

-- 2. Tenant-Owned Credential Health Check History
CREATE TABLE IF NOT EXISTS credential_health_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  credential_id uuid NOT NULL,
  provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('healthy', 'degraded', 'unhealthy', 'unknown')),
  check_type text NOT NULL CHECK (check_type IN ('scheduled', 'manual', 'passive')),
  latency_ms integer NOT NULL DEFAULT 0,
  http_status integer,
  failure_classification text CHECK (failure_classification IS NULL OR failure_classification IN ('auth_failure', 'invalid_key', 'rate_limit', 'provider_outage', 'network_failure', 'timeout', 'unknown')),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credential_health_checks_credential_fk
    FOREIGN KEY (credential_id, project_id, owner_user_id)
    REFERENCES provider_credentials(id, project_id, owner_user_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS credential_health_checks_cred_created_idx
  ON credential_health_checks (credential_id, created_at DESC);

CREATE INDEX IF NOT EXISTS credential_health_checks_proj_created_idx
  ON credential_health_checks (project_id, created_at DESC);

-- 3. Grants for nova_app and nova_gw_runtime
GRANT SELECT, INSERT, UPDATE, DELETE ON credential_health_checks TO nova_app;
GRANT SELECT ON credential_health_checks TO nova_gw_runtime;

-- 4. Row-Level Security for credential_health_checks
ALTER TABLE credential_health_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE credential_health_checks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS credential_health_checks_owner_isolation ON credential_health_checks;
CREATE POLICY credential_health_checks_owner_isolation ON credential_health_checks
  USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

-- 5. Update nova_gateway_select_eligible_credential with Health Status Filtering and Priority
CREATE OR REPLACE FUNCTION nova_gateway_select_eligible_credential(
  p_project_id uuid,
  p_provider_slug text,
  p_group_id uuid DEFAULT NULL
)
RETURNS TABLE (
  credential_id uuid,
  group_id uuid,
  provider_slug text,
  encrypted_secret text,
  wrapped_dek text,
  key_version integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_provider_id uuid;
  v_is_active boolean;
BEGIN
  SELECT p.id, p.is_active INTO v_provider_id, v_is_active
  FROM providers p
  WHERE p.slug = p_provider_slug;

  IF v_provider_id IS NULL OR v_is_active IS NOT TRUE THEN
    RETURN;
  END IF;

  -- 1. If explicit group requested, look strictly in that group
  IF p_group_id IS NOT NULL THEN
    RETURN QUERY
    SELECT
      gc.credential_id,
      gc.group_id,
      p_provider_slug AS provider_slug,
      pc.encrypted_secret,
      pc.wrapped_dek,
      pc.key_version
    FROM group_credentials gc
    JOIN api_groups g ON g.id = gc.group_id
    JOIN provider_credentials pc ON pc.id = gc.credential_id
    WHERE gc.project_id = p_project_id
      AND gc.group_id = p_group_id
      AND g.is_enabled = true
      AND gc.is_enabled = true
      AND pc.status = 'active'
      AND pc.validation_status != 'invalid'
      AND pc.health_status != 'unhealthy'
      AND pc.provider_id = v_provider_id
    ORDER BY
      CASE
        WHEN pc.health_status = 'healthy' THEN 1
        WHEN pc.health_status = 'unknown' THEN 2
        WHEN pc.health_status = 'degraded' THEN 3
        ELSE 4
      END ASC,
      gc.weight DESC
    LIMIT 1;
    RETURN;
  END IF;

  -- 2. Query eligible credentials assigned to active groups for this project
  RETURN QUERY
  SELECT
    gc.credential_id,
    gc.group_id,
    p_provider_slug AS provider_slug,
    pc.encrypted_secret,
    pc.wrapped_dek,
    pc.key_version
  FROM group_credentials gc
  JOIN api_groups g ON g.id = gc.group_id
  JOIN provider_credentials pc ON pc.id = gc.credential_id
  WHERE gc.project_id = p_project_id
    AND g.is_enabled = true
    AND gc.is_enabled = true
    AND pc.status = 'active'
    AND pc.validation_status != 'invalid'
    AND pc.health_status != 'unhealthy'
    AND pc.provider_id = v_provider_id
  ORDER BY
    g.priority_tier ASC,
    CASE
      WHEN pc.health_status = 'healthy' THEN 1
      WHEN pc.health_status = 'unknown' THEN 2
      WHEN pc.health_status = 'degraded' THEN 3
      ELSE 4
    END ASC,
    gc.weight DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN;
  END IF;

  -- 3. Fallback: Query active credentials directly from project vault
  RETURN QUERY
  SELECT
    pc.id AS credential_id,
    NULL::uuid AS group_id,
    p_provider_slug AS provider_slug,
    pc.encrypted_secret,
    pc.wrapped_dek,
    pc.key_version
  FROM provider_credentials pc
  WHERE pc.project_id = p_project_id
    AND pc.provider_id = v_provider_id
    AND pc.status = 'active'
    AND pc.validation_status != 'invalid'
    AND pc.health_status != 'unhealthy'
  ORDER BY
    CASE
      WHEN pc.health_status = 'healthy' THEN 1
      WHEN pc.health_status = 'unknown' THEN 2
      WHEN pc.health_status = 'degraded' THEN 3
      ELSE 4
    END ASC,
    pc.created_at DESC
  LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION nova_gateway_select_eligible_credential(uuid, text, uuid)
  TO nova_app, nova_gw_runtime;

-- 6. Update nova_gateway_record_request with Passive Health Updating
CREATE OR REPLACE FUNCTION nova_gateway_record_request(
  p_request_id text,
  p_project_id uuid,
  p_key_id uuid,
  p_provider_slug text,
  p_requested_model text,
  p_resolved_model text,
  p_group_id uuid,
  p_credential_id uuid,
  p_status text,
  p_http_status integer,
  p_is_streaming boolean,
  p_duration_ms integer,
  p_input_tokens integer,
  p_output_tokens integer,
  p_total_tokens integer,
  p_error_code text,
  p_error_message text,
  p_client_ip_prefix text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inserted_id uuid;
  v_class text;
  v_new_health text;
BEGIN
  -- Insert into gateway_requests log
  INSERT INTO gateway_requests (
    request_id,
    project_id,
    key_id,
    provider_slug,
    requested_model,
    resolved_model,
    group_id,
    credential_id,
    status,
    http_status,
    is_streaming,
    duration_ms,
    input_tokens,
    output_tokens,
    total_tokens,
    error_code,
    error_message,
    client_ip_prefix
  )
  VALUES (
    p_request_id,
    p_project_id,
    p_key_id,
    p_provider_slug,
    p_requested_model,
    p_resolved_model,
    p_group_id,
    p_credential_id,
    p_status,
    p_http_status,
    p_is_streaming,
    p_duration_ms,
    p_input_tokens,
    p_output_tokens,
    p_total_tokens,
    p_error_code,
    p_error_message,
    p_client_ip_prefix
  )
  RETURNING id INTO v_inserted_id;

  -- Passive Health Update on Credential if credential_id is set
  IF p_credential_id IS NOT NULL THEN
    IF p_status = 'success' AND p_http_status = 200 THEN
      UPDATE provider_credentials
      SET
        health_status = CASE WHEN p_duration_ms > 4000 THEN 'degraded' ELSE 'healthy' END,
        last_healthy_at = now(),
        last_health_checked_at = now(),
        consecutive_failure_count = 0,
        health_latency_ms = p_duration_ms,
        last_failure_reason = NULL,
        last_failure_classification = NULL
      WHERE id = p_credential_id AND status = 'active';
    ELSIF p_status = 'error' THEN
      IF p_http_status IN (401, 403) THEN
        v_class := 'auth_failure';
      ELSIF p_http_status = 429 THEN
        v_class := 'rate_limit';
      ELSIF p_http_status >= 500 THEN
        v_class := 'provider_outage';
      ELSIF p_error_code = 'GATEWAY_TIMEOUT' OR p_http_status = 504 THEN
        v_class := 'timeout';
      ELSE
        v_class := 'network_failure';
      END IF;

      UPDATE provider_credentials
      SET
        consecutive_failure_count = consecutive_failure_count + 1,
        last_health_checked_at = now(),
        last_failure_reason = SUBSTRING(COALESCE(p_error_message, p_error_code, 'Gateway request failed'), 1, 255),
        last_failure_classification = v_class,
        health_latency_ms = p_duration_ms,
        health_status = CASE
          WHEN v_class = 'auth_failure' THEN 'unhealthy'
          WHEN v_class = 'rate_limit' THEN 'degraded'
          WHEN consecutive_failure_count + 1 >= 3 THEN 'unhealthy'
          ELSE 'degraded'
        END
      WHERE id = p_credential_id AND status = 'active';
    END IF;
  END IF;

  RETURN v_inserted_id;
END;
$$;

GRANT EXECUTE ON FUNCTION nova_gateway_record_request(
  text, uuid, uuid, text, text, text, uuid, uuid, text, integer, boolean, integer, integer, integer, integer, text, text, text
) TO nova_app, nova_gw_runtime;

-- 7. Scheduler Function for Listing Credentials Needing Health Check
CREATE OR REPLACE FUNCTION nova_cron_list_credentials_for_health_check(
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  credential_id uuid,
  project_id uuid,
  owner_user_id uuid,
  provider_id uuid,
  provider_slug text,
  encrypted_secret text,
  wrapped_dek text,
  key_version integer,
  consecutive_failure_count integer,
  health_status text,
  last_health_checked_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  SELECT
    pc.id AS credential_id,
    pc.project_id,
    pc.owner_user_id,
    pc.provider_id,
    p.slug AS provider_slug,
    pc.encrypted_secret,
    pc.wrapped_dek,
    pc.key_version,
    pc.consecutive_failure_count,
    pc.health_status,
    pc.last_health_checked_at
  FROM provider_credentials pc
  JOIN providers p ON p.id = pc.provider_id
  WHERE pc.status = 'active'
    AND p.is_active = true
    AND (
      pc.last_health_checked_at IS NULL
      OR pc.last_health_checked_at <= (now() - (INTERVAL '60 seconds' * power(2, LEAST(pc.consecutive_failure_count, 4))))
    )
  ORDER BY pc.last_health_checked_at ASC NULLS FIRST
  LIMIT p_limit;
END;
$$;

GRANT EXECUTE ON FUNCTION nova_cron_list_credentials_for_health_check(integer)
  TO nova_app, nova_cp_runtime;
