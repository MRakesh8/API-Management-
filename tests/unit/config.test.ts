import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadWorkspaceEnv } from '@nova/database';
import { loadControlPlaneConfig } from '../../apps/control-plane/src/config.js';
import { loadGatewayConfig } from '../../apps/gateway/src/config.js';

const BASE_CP_ENV = {
  CONTROL_PLANE_DATABASE_URL: 'postgresql://nova_cp_runtime:pw@localhost:5432/nova_hub',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'test-session-secret-at-least-32-chars!!',
  API_KEY_PEPPER: 'test-api-key-pepper-at-least-32-chars!!',
  OAUTH_TX_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  GOOGLE_CLIENT_ID: 'client.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  GOOGLE_REDIRECT_URI: 'http://localhost:5173/api/cp/auth/google/callback',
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
});
