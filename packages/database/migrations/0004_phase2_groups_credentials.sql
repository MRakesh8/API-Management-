-- Phase 2 API Groups and Provider Credential Management Schema & RLS

-- 1. Global Provider & Model Catalog Tables
CREATE TABLE IF NOT EXISTS providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  display_name text NOT NULL,
  base_url text NOT NULL,
  auth_scheme text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  supports_validation boolean NOT NULL DEFAULT false,
  capabilities_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS model_registry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  model_id text NOT NULL,
  display_name text NOT NULL,
  capabilities_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  context_window integer,
  max_output_tokens integer,
  is_active boolean NOT NULL DEFAULT false,
  availability_source text NOT NULL DEFAULT 'catalog' CHECK (availability_source IN ('catalog', 'discovered')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT model_registry_provider_model_uidx UNIQUE (provider_id, model_id)
);

-- 2. Tenant-Owned API Groups
CREATE TABLE IF NOT EXISTS api_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_enabled boolean NOT NULL DEFAULT true,
  priority_tier integer NOT NULL DEFAULT 1 CHECK (priority_tier >= 1 AND priority_tier <= 100),
  weight integer NOT NULL DEFAULT 100 CHECK (weight >= 1 AND weight <= 1000),
  routing_mode text NOT NULL DEFAULT 'hybrid' CHECK (routing_mode IN ('hybrid')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT api_groups_project_owner_fk FOREIGN KEY (project_id, owner_user_id) REFERENCES projects(id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT api_groups_project_name_uidx UNIQUE (project_id, name),
  CONSTRAINT api_groups_id_project_owner_uniq UNIQUE (id, project_id, owner_user_id)
);
CREATE INDEX IF NOT EXISTS api_groups_project_enabled_priority_idx ON api_groups (project_id, is_enabled, priority_tier);

-- 3. Tenant-Owned Provider Credentials Vault
CREATE TABLE IF NOT EXISTS provider_credentials (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  label text NOT NULL,
  key_mask text NOT NULL,
  encrypted_secret text NOT NULL,
  wrapped_dek text NOT NULL,
  key_version integer NOT NULL DEFAULT 1 CHECK (key_version >= 1),
  secret_version integer NOT NULL DEFAULT 1 CHECK (secret_version >= 1),
  secret_fingerprint text NOT NULL,
  fingerprint_version integer NOT NULL DEFAULT 1 CHECK (fingerprint_version >= 1),
  quota_scope_tag text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  validation_status text NOT NULL DEFAULT 'untested' CHECK (validation_status IN ('untested', 'valid', 'invalid', 'error')),
  last_validated_at timestamptz,
  last_validation_started_at timestamptz,
  last_validation_error text,
  discovered_models_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT provider_credentials_project_owner_fk FOREIGN KEY (project_id, owner_user_id) REFERENCES projects(id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT provider_credentials_id_project_owner_uniq UNIQUE (id, project_id, owner_user_id),
  CONSTRAINT provider_credentials_composite_target_uniq UNIQUE (id, project_id, owner_user_id, provider_id)
);
CREATE INDEX IF NOT EXISTS provider_credentials_project_provider_status_idx ON provider_credentials (project_id, provider_id, status);

-- 4. Multi-Version Credential Fingerprints
CREATE TABLE IF NOT EXISTS credential_fingerprints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  credential_id uuid NOT NULL,
  fingerprint_version integer NOT NULL CHECK (fingerprint_version >= 1),
  fingerprint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credential_fingerprints_target_fk FOREIGN KEY (credential_id, project_id, owner_user_id, provider_id) REFERENCES provider_credentials(id, project_id, owner_user_id, provider_id) ON DELETE CASCADE,
  CONSTRAINT credential_fingerprints_proj_prov_ver_fp_uidx UNIQUE (project_id, provider_id, fingerprint_version, fingerprint),
  CONSTRAINT credential_fingerprints_cred_ver_uidx UNIQUE (credential_id, fingerprint_version)
);
CREATE INDEX IF NOT EXISTS credential_fingerprints_credential_id_idx ON credential_fingerprints (credential_id);
CREATE INDEX IF NOT EXISTS credential_fingerprints_version_idx ON credential_fingerprints (fingerprint_version);

-- 5. Tenant-Owned Group Credentials Membership
CREATE TABLE IF NOT EXISTS group_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  group_id uuid NOT NULL,
  credential_id uuid NOT NULL,
  is_enabled boolean NOT NULL DEFAULT true,
  weight integer NOT NULL DEFAULT 100 CHECK (weight >= 1 AND weight <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT group_credentials_group_fk FOREIGN KEY (group_id, project_id, owner_user_id) REFERENCES api_groups(id, project_id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT group_credentials_credential_fk FOREIGN KEY (credential_id, project_id, owner_user_id) REFERENCES provider_credentials(id, project_id, owner_user_id) ON DELETE CASCADE,
  CONSTRAINT group_credentials_group_credential_uidx UNIQUE (group_id, credential_id)
);

-- 6. Tenant-Owned Routing Policies Scaffold
CREATE TABLE IF NOT EXISTS routing_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  group_id uuid,
  strategy text NOT NULL DEFAULT 'hybrid' CHECK (strategy IN ('hybrid')),
  model_aliases_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  failover_enabled boolean NOT NULL DEFAULT true,
  timeout_ms integer NOT NULL DEFAULT 30000 CHECK (timeout_ms >= 1000 AND timeout_ms <= 300000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT routing_policies_project_owner_fk FOREIGN KEY (project_id, owner_user_id) REFERENCES projects(id, owner_user_id) ON DELETE CASCADE
);

-- 7. Seed Initial Providers Catalog
INSERT INTO providers (slug, display_name, base_url, auth_scheme, is_active, supports_validation, capabilities_json)
VALUES
  ('gemini', 'Google Gemini', 'https://generativelanguage.googleapis.com', 'x-goog-api-key', true, true, '{"adapterStatus": "active"}'::jsonb),
  ('openai', 'OpenAI', 'https://api.openai.com', 'bearer', true, false, '{"adapterStatus": "planned"}'::jsonb),
  ('groq', 'Groq', 'https://api.groq.com', 'bearer', true, false, '{"adapterStatus": "planned"}'::jsonb)
ON CONFLICT (slug) DO UPDATE
SET display_name = EXCLUDED.display_name,
    base_url = EXCLUDED.base_url,
    auth_scheme = EXCLUDED.auth_scheme,
    is_active = EXCLUDED.is_active,
    supports_validation = EXCLUDED.supports_validation,
    capabilities_json = EXCLUDED.capabilities_json;

-- Seed Initial Model Stubs
DO $$
DECLARE
  gemini_id uuid;
BEGIN
  SELECT id INTO gemini_id FROM providers WHERE slug = 'gemini';
  IF gemini_id IS NOT NULL THEN
    INSERT INTO model_registry (provider_id, model_id, display_name, is_active, availability_source)
    VALUES
      (gemini_id, 'models/gemini-2.5-flash', 'Gemini 2.5 Flash', false, 'catalog'),
      (gemini_id, 'models/gemini-2.5-pro', 'Gemini 2.5 Pro', false, 'catalog'),
      (gemini_id, 'models/gemini-1.5-flash', 'Gemini 1.5 Flash', false, 'catalog')
    ON CONFLICT (provider_id, model_id) DO NOTHING;
  END IF;
END $$;

-- 8. Table Permissions for nova_app
GRANT SELECT ON providers, model_registry TO nova_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON api_groups, provider_credentials, credential_fingerprints, group_credentials, routing_policies TO nova_app;

-- 9. Row-Level Security
ALTER TABLE api_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_groups FORCE ROW LEVEL SECURITY;

ALTER TABLE provider_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_credentials FORCE ROW LEVEL SECURITY;

ALTER TABLE credential_fingerprints ENABLE ROW LEVEL SECURITY;
ALTER TABLE credential_fingerprints FORCE ROW LEVEL SECURITY;

ALTER TABLE group_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE group_credentials FORCE ROW LEVEL SECURITY;

ALTER TABLE routing_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE routing_policies FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS api_groups_owner_isolation ON api_groups;
CREATE POLICY api_groups_owner_isolation ON api_groups
  USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

DROP POLICY IF EXISTS provider_credentials_owner_isolation ON provider_credentials;
CREATE POLICY provider_credentials_owner_isolation ON provider_credentials
  USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

DROP POLICY IF EXISTS credential_fingerprints_owner_isolation ON credential_fingerprints;
CREATE POLICY credential_fingerprints_owner_isolation ON credential_fingerprints
  USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

DROP POLICY IF EXISTS group_credentials_owner_isolation ON group_credentials;
CREATE POLICY group_credentials_owner_isolation ON group_credentials
  USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

DROP POLICY IF EXISTS routing_policies_owner_isolation ON routing_policies;
CREATE POLICY routing_policies_owner_isolation ON routing_policies
  USING (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
  WITH CHECK (owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);
