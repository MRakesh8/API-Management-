-- Phase 6 Analytics Optimization Indexes

CREATE INDEX IF NOT EXISTS gateway_requests_group_idx ON gateway_requests (group_id);
CREATE INDEX IF NOT EXISTS gateway_requests_model_idx ON gateway_requests (requested_model);
CREATE INDEX IF NOT EXISTS gateway_requests_created_at_idx ON gateway_requests (created_at DESC);
CREATE INDEX IF NOT EXISTS gateway_requests_proj_created_idx ON gateway_requests (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gateway_requests_proj_prov_created_idx ON gateway_requests (project_id, provider_slug, created_at DESC);
