-- Phase 3 Gateway Requests, Observability & Model Registry Seeding

-- 1. Gateway Requests Logging Table
CREATE TABLE IF NOT EXISTS gateway_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id text NOT NULL UNIQUE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key_id uuid REFERENCES project_api_keys(id) ON DELETE SET NULL,
  provider_slug text NOT NULL,
  requested_model text NOT NULL,
  resolved_model text NOT NULL,
  group_id uuid REFERENCES api_groups(id) ON DELETE SET NULL,
  credential_id uuid REFERENCES provider_credentials(id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('success', 'error')),
  http_status integer NOT NULL,
  is_streaming boolean NOT NULL DEFAULT false,
  duration_ms integer NOT NULL,
  input_tokens integer,
  output_tokens integer,
  total_tokens integer,
  error_code text,
  error_message text,
  client_ip_prefix text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS gateway_requests_project_created_idx ON gateway_requests (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gateway_requests_provider_idx ON gateway_requests (provider_slug);
CREATE INDEX IF NOT EXISTS gateway_requests_status_idx ON gateway_requests (status);

-- 2. Permissions for nova_app
GRANT SELECT, INSERT, DELETE ON gateway_requests TO nova_app;

-- 3. Row-Level Security on gateway_requests
ALTER TABLE gateway_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE gateway_requests FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gateway_requests_project_owner_isolation ON gateway_requests;
CREATE POLICY gateway_requests_project_owner_isolation ON gateway_requests
  USING (
    EXISTS (
      SELECT 1 FROM projects p
      WHERE p.id = gateway_requests.project_id
        AND p.owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM projects p
      WHERE p.id = gateway_requests.project_id
        AND p.owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    )
  );

-- 4. SECURITY DEFINER function for gateway recording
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
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
  RETURNING id;
$$;

GRANT EXECUTE ON FUNCTION nova_gateway_record_request(
  text, uuid, uuid, text, text, text, uuid, uuid, text, integer, boolean, integer, integer, integer, integer, text, text, text
) TO nova_app, nova_gw_runtime;

-- 5. SECURITY DEFINER function for Gateway credential selection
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
      AND pc.provider_id = v_provider_id
    ORDER BY gc.weight DESC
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
    AND pc.provider_id = v_provider_id
  ORDER BY g.priority_tier ASC, gc.weight DESC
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
  ORDER BY pc.created_at DESC
  LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION nova_gateway_select_eligible_credential(uuid, text, uuid)
  TO nova_app, nova_gw_runtime;

-- 6. SECURITY DEFINER function for Gateway model registry listing
CREATE OR REPLACE FUNCTION nova_gateway_list_models()
RETURNS TABLE (
  model_id text,
  provider_slug text,
  created_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT m.model_id, p.slug AS provider_slug, m.created_at
  FROM model_registry m
  JOIN providers p ON p.id = m.provider_id
  WHERE m.is_active = true
  ORDER BY p.slug, m.model_id;
$$;

GRANT EXECUTE ON FUNCTION nova_gateway_list_models()
  TO nova_app, nova_gw_runtime;

-- 7. Seed OpenAI, Groq & Gemini Models into Model Registry
DO $$
DECLARE
  openai_id uuid;
  groq_id uuid;
  gemini_id uuid;
BEGIN
  SELECT id INTO openai_id FROM providers WHERE slug = 'openai';
  IF openai_id IS NOT NULL THEN
    INSERT INTO model_registry (provider_id, model_id, display_name, is_active, availability_source)
    VALUES
      (openai_id, 'gpt-4o', 'GPT-4o', true, 'catalog'),
      (openai_id, 'gpt-4o-mini', 'GPT-4o Mini', true, 'catalog'),
      (openai_id, 'gpt-3.5-turbo', 'GPT-3.5 Turbo', true, 'catalog')
    ON CONFLICT (provider_id, model_id) DO NOTHING;
  END IF;

  SELECT id INTO groq_id FROM providers WHERE slug = 'groq';
  IF groq_id IS NOT NULL THEN
    INSERT INTO model_registry (provider_id, model_id, display_name, is_active, availability_source)
    VALUES
      (groq_id, 'llama-3.3-70b-versatile', 'Llama 3.3 70B Versatile', true, 'catalog'),
      (groq_id, 'llama-3.1-8b-instant', 'Llama 3.1 8B Instant', true, 'catalog'),
      (groq_id, 'mixtral-8x7b-32768', 'Mixtral 8x7B', true, 'catalog')
    ON CONFLICT (provider_id, model_id) DO NOTHING;
  END IF;

  SELECT id INTO gemini_id FROM providers WHERE slug = 'gemini';
  IF gemini_id IS NOT NULL THEN
    INSERT INTO model_registry (provider_id, model_id, display_name, is_active, availability_source)
    VALUES
      (gemini_id, 'gemini-1.5-flash', 'Gemini 1.5 Flash', true, 'catalog'),
      (gemini_id, 'gemini-1.5-pro', 'Gemini 1.5 Pro', true, 'catalog'),
      (gemini_id, 'gemini-2.5-flash', 'Gemini 2.5 Flash', true, 'catalog')
    ON CONFLICT (provider_id, model_id) DO NOTHING;
  END IF;
END $$;
