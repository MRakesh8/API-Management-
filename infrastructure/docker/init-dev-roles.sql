-- Local development Docker bootstrap only.
-- Creates runtime connection roles with dev passwords matching .env.example.
-- Production environments should provision strong role passwords out-of-band.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_cp_runtime') THEN
    CREATE ROLE nova_cp_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT LOGIN NOBYPASSRLS PASSWORD 'nova_cp_dev_password';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nova_gw_runtime') THEN
    CREATE ROLE nova_gw_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT LOGIN NOBYPASSRLS PASSWORD 'nova_gw_dev_password';
  END IF;
END $$;
