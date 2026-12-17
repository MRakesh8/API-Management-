import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createPgliteTestDatabase,
  getMigrationStatus,
  loadWorkspaceEnv,
  redactConnectionUrl,
  runMigrations,
  validateDatabaseUrl,
  verifySchemaAndRoles,
} from '@nova/database';
import { loadControlPlaneConfig } from '../../apps/control-plane/src/config.js';
import { loadGatewayConfig } from '../../apps/gateway/src/config.js';

const VALID_PROD_KEK = 'prod-master-kek-must-be-very-secure-32b!';
const VALID_PROD_FP = 'prod-fingerprint-secret-must-be-secure-32b!';

const BASE_CP_ENV = {
  CONTROL_PLANE_DATABASE_URL: 'postgresql://nova_cp_runtime:pw@localhost:5432/nova_hub',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'test-session-secret-at-least-32-chars!!',
  API_KEY_PEPPER: 'test-api-key-pepper-at-least-32-chars!!',
  OAUTH_TX_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  GOOGLE_CLIENT_ID: 'client.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  GOOGLE_REDIRECT_URI: 'http://localhost:5173/api/cp/auth/google/callback',
  MASTER_KEK: VALID_PROD_KEK,
  CREDENTIAL_FINGERPRINT_SECRET: VALID_PROD_FP,
};

describe('Control Plane & Gateway Configuration', () => {
  it('defaults COOKIE_SECURE to true in production when omitted', () => {
    const cfg = loadControlPlaneConfig({
      ...BASE_CP_ENV,
      NODE_ENV: 'production',
    });
    expect(cfg.cookieSecure).toBe(true);
  });

  it('respects explicit COOKIE_SECURE=true in development', () => {
    const cfg = loadControlPlaneConfig({
      ...BASE_CP_ENV,
      NODE_ENV: 'development',
      COOKIE_SECURE: 'true',
    });
    expect(cfg.cookieSecure).toBe(true);
  });

  it('allows explicit COOKIE_SECURE=false only when deliberately configured', () => {
    const cfg = loadControlPlaneConfig({
      ...BASE_CP_ENV,
      NODE_ENV: 'production',
      COOKIE_SECURE: 'false',
    });
    expect(cfg.cookieSecure).toBe(false);

    const devDefault = loadControlPlaneConfig({
      ...BASE_CP_ENV,
      NODE_ENV: 'development',
    });
    expect(devDefault.cookieSecure).toBe(false);
  });

  it('prefers restricted runtime database URLs over DATABASE_URL', () => {
    const cp = loadControlPlaneConfig({
      ...BASE_CP_ENV,
      DATABASE_URL: 'postgresql://nova_owner:pw@localhost:5432/nova_hub',
    });
    expect(cp.databaseUrl).toBe(BASE_CP_ENV.CONTROL_PLANE_DATABASE_URL);

    const gw = loadGatewayConfig({
      GATEWAY_DATABASE_URL: 'postgresql://nova_gw_runtime:pw@localhost:5432/nova_hub',
      DATABASE_URL: 'postgresql://nova_owner:pw@localhost:5432/nova_hub',
      REDIS_URL: 'redis://localhost:6379',
      API_KEY_PEPPER: 'test-api-key-pepper-at-least-32-chars!!',
    });
    expect(gw.databaseUrl).toBe('postgresql://nova_gw_runtime:pw@localhost:5432/nova_hub');
  });

  it('loads .env variables via loadWorkspaceEnv without overriding existing process.env keys', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-env-test-'));
    try {
      const envPath = path.join(tmpDir, '.env');
      fs.writeFileSync(
        envPath,
        'NOVA_TEST_LOAD_VAR=from_file\nNOVA_TEST_OVERRIDE_VAR=from_file\n',
        'utf8',
      );
      process.env['NOVA_TEST_OVERRIDE_VAR'] = 'already_set';
      delete process.env['NOVA_TEST_LOAD_VAR'];

      const loadedFrom = loadWorkspaceEnv(tmpDir);
      expect(loadedFrom).toBe(envPath);
      expect(process.env['NOVA_TEST_LOAD_VAR']).toBe('from_file');
      expect(process.env['NOVA_TEST_OVERRIDE_VAR']).toBe('already_set');
    } finally {
      delete process.env['NOVA_TEST_LOAD_VAR'];
      delete process.env['NOVA_TEST_OVERRIDE_VAR'];
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  describe('Cryptographic Configuration Hardening', () => {
    it('requires MASTER_KEK in production and fails if omitted', () => {
      const prodEnv = { ...BASE_CP_ENV, NODE_ENV: 'production' as const };
      delete (prodEnv as Record<string, string | undefined>)['MASTER_KEK'];

      expect(() => loadControlPlaneConfig(prodEnv)).toThrow(/MASTER_KEK is strictly required in production/);
    });

    it('rejects development default MASTER_KEK in production', () => {
      expect(() =>
        loadControlPlaneConfig({
          ...BASE_CP_ENV,
          NODE_ENV: 'production',
          MASTER_KEK: 'nova-master-kek-must-be-at-least-32-bytes-long!',
        }),
      ).toThrow(/MASTER_KEK cannot use the insecure development default key/);
    });

    it('requires CREDENTIAL_FINGERPRINT_SECRET in production and fails if omitted', () => {
      const prodEnv = { ...BASE_CP_ENV, NODE_ENV: 'production' as const };
      delete (prodEnv as Record<string, string | undefined>)['CREDENTIAL_FINGERPRINT_SECRET'];

      expect(() => loadControlPlaneConfig(prodEnv)).toThrow(
        /CREDENTIAL_FINGERPRINT_SECRET is strictly required in production/,
      );
    });

    it('rejects development default CREDENTIAL_FINGERPRINT_SECRET in production', () => {
      expect(() =>
        loadControlPlaneConfig({
          ...BASE_CP_ENV,
          NODE_ENV: 'production',
          CREDENTIAL_FINGERPRINT_SECRET: 'nova-credential-fingerprint-secret-32b!',
        }),
      ).toThrow(/CREDENTIAL_FINGERPRINT_SECRET cannot use the insecure development default key/);
    });

    it('allows omitted MASTER_KEK and CREDENTIAL_FINGERPRINT_SECRET in development/test', () => {
      const devEnv = { ...BASE_CP_ENV, NODE_ENV: 'development' as const };
      delete (devEnv as Record<string, string | undefined>)['MASTER_KEK'];
      delete (devEnv as Record<string, string | undefined>)['CREDENTIAL_FINGERPRINT_SECRET'];

      const cfg = loadControlPlaneConfig(devEnv);
      expect(cfg.masterKek).toBe('nova-master-kek-must-be-at-least-32-bytes-long!');
      expect(cfg.credentialFingerprintSecret).toBe('nova-credential-fingerprint-secret-32b!');
    });

    it('succeeds in production when valid custom 32-byte keys are supplied', () => {
      const cfg = loadControlPlaneConfig({
        ...BASE_CP_ENV,
        NODE_ENV: 'production',
        MASTER_KEK: 'a-super-secret-master-kek-for-prod-32bytes!',
        CREDENTIAL_FINGERPRINT_SECRET: 'a-super-secret-fingerprint-prod-32bytes!',
      });
      expect(cfg.masterKek).toBe('a-super-secret-master-kek-for-prod-32bytes!');
      expect(cfg.credentialFingerprintSecret).toBe('a-super-secret-fingerprint-prod-32bytes!');
    });
  });

  describe('Render PORT Fallback & Neon Database URL Validation', () => {
    it('falls back to Render PORT when service-specific port is unset', () => {
      const cp = loadControlPlaneConfig({
        ...BASE_CP_ENV,
        PORT: '10000',
      });
      expect(cp.port).toBe(10000);

      const cpOverride = loadControlPlaneConfig({
        ...BASE_CP_ENV,
        PORT: '10000',
        CONTROL_PLANE_PORT: '4000',
      });
      expect(cpOverride.port).toBe(4000);

      const gw = loadGatewayConfig({
        GATEWAY_DATABASE_URL: 'postgresql://nova_gw_runtime:pw@localhost:5432/nova_hub',
        REDIS_URL: 'redis://localhost:6379',
        API_KEY_PEPPER: 'test-api-key-pepper-at-least-32-chars!!',
        PORT: '10001',
      });
      expect(gw.port).toBe(10001);

      const gwOverride = loadGatewayConfig({
        GATEWAY_DATABASE_URL: 'postgresql://nova_gw_runtime:pw@localhost:5432/nova_hub',
        REDIS_URL: 'redis://localhost:6379',
        API_KEY_PEPPER: 'test-api-key-pepper-at-least-32-chars!!',
        PORT: '10001',
        GATEWAY_PORT: '4100',
      });
      expect(gwOverride.port).toBe(4100);
    });

    it('validates Neon direct and pooled URLs and redacts passwords', () => {
      const direct = validateDatabaseUrl(
        'postgresql://neondb_owner:super_secret_pw@ep-test-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require',
        'DATABASE_MIGRATION_URL',
      );
      expect(direct.isPooledNeon).toBe(false);
      expect(direct.hostname).toBe('ep-test-123.ap-southeast-1.aws.neon.tech');
      expect(direct.database).toBe('neondb');
      expect(direct.redacted).not.toContain('super_secret_pw');
      expect(direct.redacted).toBe(
        'postgresql://neondb_owner@ep-test-123.ap-southeast-1.aws.neon.tech/neondb',
      );

      const pooled = validateDatabaseUrl(
        'postgresql://nova_cp_runtime:secret_cp@ep-test-123-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require',
        'CONTROL_PLANE_DATABASE_URL',
      );
      expect(pooled.isPooledNeon).toBe(true);
      expect(redactConnectionUrl(pooled.url)).not.toContain('secret_cp');
    });

    it('rejects copied JS/CLI snippets and placeholders without leaking secrets', () => {
      expect(() =>
        validateDatabaseUrl(
          "import { neon } from '@neondatabase/serverless'; const sql = neon(process.env.DATABASE_URL);",
          'DATABASE_MIGRATION_URL',
        ),
      ).toThrow(/snippet/i);

      expect(() =>
        validateDatabaseUrl(
          "psql 'postgresql://neondb_owner:secret123@ep-test.aws.neon.tech/neondb?sslmode=require'",
          'DATABASE_MIGRATION_URL',
        ),
      ).toThrow(/snippet/i);

      expect(() =>
        validateDatabaseUrl('postgresql://user:secret123@base/neondb', 'DATABASE_MIGRATION_URL'),
      ).toThrow(/invalid or placeholder hostname/i);
    });

    it('reports migration status idempotently and verifies core tables and runtime roles', async () => {
      const dbConn = await createPgliteTestDatabase();
      try {
        const status = await getMigrationStatus(dbConn);
        expect(status.total).toBeGreaterThanOrEqual(9);
        expect(status.applied).toHaveLength(status.total);
        expect(status.pending).toEqual([]);

        const secondRun = await runMigrations(dbConn);
        expect(secondRun).toEqual([]);

        const verification = await verifySchemaAndRoles(dbConn);
        expect(verification.missingTables).toEqual([]);
        expect(verification.missingRoles).toEqual([]);
        expect(verification.rlsEnabledTableCount).toBeGreaterThanOrEqual(11);
        expect(verification.roles.every((r) => !r.rolsuper && !r.rolbypassrls)).toBe(true);
      } finally {
        await dbConn.close();
      }
    });
  });
});
