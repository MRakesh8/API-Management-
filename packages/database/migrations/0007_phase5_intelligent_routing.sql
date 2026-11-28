-- Phase 5 Intelligent Routing & Failover Schema & Stored Procedures

-- 1. Extend api_groups with Routing & Failover Configuration
ALTER TABLE api_groups
  ADD COLUMN IF NOT EXISTS routing_strategy text NOT NULL DEFAULT 'health_priority'
    CHECK (routing_strategy IN ('health_priority', 'weighted', 'latency_optimized')),
  ADD COLUMN IF NOT EXISTS failover_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS max_failover_attempts integer NOT NULL DEFAULT 3
    CHECK (max_failover_attempts BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS circuit_breaker_enabled boolean NOT NULL DEFAULT true;

-- 2. Extend gateway_requests with Routing & Failover Telemetry
ALTER TABLE gateway_requests
  ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS failover_reason text,
  ADD COLUMN IF NOT EXISTS circuit_breaker_status text,
  ADD COLUMN IF NOT EXISTS attempted_credentials text[];

-- 3. Stored Procedure: nova_gateway_select_eligible_credentials_pool
-- Returns an ordered pool of eligible candidates for intelligent routing and failover
CREATE OR REPLACE FUNCTION nova_gateway_select_eligible_credentials_pool(
  p_project_id uuid,
  p_provider_slug text,
  p_group_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 5,
  p_exclude_ids uuid[] DEFAULT ARRAY[]::uuid[]
)
RETURNS TABLE (
  credential_id uuid,
  group_id uuid,
  provider_slug text,
  encrypted_secret text,
  wrapped_dek text,
  key_version integer,
  health_status text,
  health_latency_ms integer,
  priority_tier integer,
  weight integer,
  routing_strategy text,
  failover_enabled boolean,
  max_failover_attempts integer,
  circuit_breaker_enabled boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_provider_id uuid;
  v_is_active boolean;
BEGIN
  -- Verify provider exists and is active
  SELECT p.id, p.is_active INTO v_provider_id, v_is_active
  FROM providers p
  WHERE p.slug = p_provider_slug;

  IF v_provider_id IS NULL OR v_is_active IS NOT TRUE THEN
    RETURN;
  END IF;

  -- 1. If explicit group requested, query strictly within that group
  IF p_group_id IS NOT NULL THEN
    RETURN QUERY
    SELECT
      gc.credential_id,
      gc.group_id,
      p_provider_slug AS provider_slug,
      pc.encrypted_secret,
      pc.wrapped_dek,
      pc.key_version,
      pc.health_status,
      pc.health_latency_ms,
      g.priority_tier,
      gc.weight,
      g.routing_strategy,
      g.failover_enabled,
      g.max_failover_attempts,
      g.circuit_breaker_enabled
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
      AND (p_exclude_ids IS NULL OR NOT (pc.id = ANY(p_exclude_ids)))
    ORDER BY
      CASE
        WHEN pc.health_status = 'healthy' THEN 1
        WHEN pc.health_status = 'unknown' THEN 2
        WHEN pc.health_status = 'degraded' THEN 3
        ELSE 4
      END ASC,
      CASE
        WHEN g.routing_strategy = 'weighted' AND gc.weight > 0
        THEN -ln(GREATEST(random(), 1e-9)) / GREATEST(gc.weight, 1)
        ELSE NULL
      END ASC NULLS LAST,
      CASE
        WHEN g.routing_strategy = 'latency_optimized' THEN pc.health_latency_ms
        ELSE NULL
      END ASC NULLS LAST,
      gc.weight DESC,
      pc.health_latency_ms ASC NULLS LAST,
      pc.created_at DESC
    LIMIT p_limit;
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
    pc.key_version,
    pc.health_status,
    pc.health_latency_ms,
    g.priority_tier,
    gc.weight,
    g.routing_strategy,
    g.failover_enabled,
    g.max_failover_attempts,
    g.circuit_breaker_enabled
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
    AND (p_exclude_ids IS NULL OR NOT (pc.id = ANY(p_exclude_ids)))
  ORDER BY
    g.priority_tier ASC,
    CASE
      WHEN pc.health_status = 'healthy' THEN 1
      WHEN pc.health_status = 'unknown' THEN 2
      WHEN pc.health_status = 'degraded' THEN 3
      ELSE 4
    END ASC,
    CASE
      WHEN g.routing_strategy = 'weighted' AND gc.weight > 0
      THEN -ln(GREATEST(random(), 1e-9)) / GREATEST(gc.weight, 1)
      ELSE NULL
    END ASC NULLS LAST,
    CASE
      WHEN g.routing_strategy = 'latency_optimized' THEN pc.health_latency_ms
      ELSE NULL
    END ASC NULLS LAST,
    gc.weight DESC,
    pc.health_latency_ms ASC NULLS LAST,
    pc.created_at DESC
  LIMIT p_limit;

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
    pc.key_version,
    pc.health_status,
    pc.health_latency_ms,
    1 AS priority_tier,
    100 AS weight,
    'health_priority' AS routing_strategy,
    true AS failover_enabled,
    3 AS max_failover_attempts,
    true AS circuit_breaker_enabled
  FROM provider_credentials pc
  WHERE pc.project_id = p_project_id
    AND pc.provider_id = v_provider_id
    AND pc.status = 'active'
    AND pc.validation_status != 'invalid'
    AND pc.health_status != 'unhealthy'
    AND (p_exclude_ids IS NULL OR NOT (pc.id = ANY(p_exclude_ids)))
  ORDER BY
    CASE
      WHEN pc.health_status = 'healthy' THEN 1
      WHEN pc.health_status = 'unknown' THEN 2
      WHEN pc.health_status = 'degraded' THEN 3
      ELSE 4
    END ASC,
    pc.health_latency_ms ASC NULLS LAST,
    pc.created_at DESC
  LIMIT p_limit;
END;
$$;

GRANT EXECUTE ON FUNCTION nova_gateway_select_eligible_credentials_pool(uuid, text, uuid, integer, uuid[])
  TO nova_app, nova_gw_runtime;

-- 4. Update nova_gateway_record_request to persist routing telemetry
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
  p_client_ip_prefix text,
  p_retry_count integer DEFAULT 0,
  p_failover_reason text DEFAULT NULL,
  p_circuit_breaker_status text DEFAULT NULL,
  p_attempted_credentials text[] DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inserted_id uuid;
  v_class text;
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
    client_ip_prefix,
    retry_count,
    failover_reason,
    circuit_breaker_status,
    attempted_credentials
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
    p_client_ip_prefix,
    COALESCE(p_retry_count, 0),
    p_failover_reason,
    p_circuit_breaker_status,
    p_attempted_credentials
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
  text, uuid, uuid, text, text, text, uuid, uuid, text, integer, boolean, integer, integer, integer, integer, text, text, text, integer, text, text, text[]
) TO nova_app, nova_gw_runtime;
