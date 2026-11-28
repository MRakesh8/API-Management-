import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createPgliteTestDatabase, type DatabaseConnection } from '../../packages/database/dist/index.js';
import { createLogger } from '../../packages/observability/dist/index.js';
import { InMemoryRedisClient } from '../../packages/redis/dist/index.js';
import {
  buildFingerprintKeyring,
  buildKekKeyring,
  verifyGoogleIdToken,
} from '../../packages/security/dist/index.js';
import { createControlPlaneApp } from '../../apps/control-plane/dist/app.js';
import type { GoogleOidcProvider } from '../../apps/control-plane/dist/oidcClient.js';
import { createGatewayApp } from '../../apps/gateway/dist/app.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DASHBOARD_DIST_DIR = path.join(ROOT_DIR, 'apps', 'dashboard', 'dist');

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

async function proxyRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  targetOrigin: string,
): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
  const targetUrl = new URL(req.url ?? '/', targetOrigin);

  const forwardHeaders = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (!v || k.toLowerCase() === 'host') continue;
    forwardHeaders.set(k, Array.isArray(v) ? v.join(', ') : v);
  }

  const upstreamRes = await fetch(targetUrl, {
    method: req.method ?? 'GET',
    headers: forwardHeaders,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
    redirect: 'manual',
  });

  res.statusCode = upstreamRes.status;
  upstreamRes.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return;
    if (key.toLowerCase() === 'transfer-encoding') return;
    res.setHeader(key, value);
  });
  const setCookies = upstreamRes.headers.getSetCookie?.() ?? [];
  if (setCookies.length > 0) {
    res.setHeader('set-cookie', setCookies);
  }

  const resBuf = Buffer.from(await upstreamRes.arrayBuffer());
  res.end(resBuf);
}

test.describe('Phase 2 E2E: API Groups & Provider Credentials Vault', () => {
  let dbConn: DatabaseConnection;
  let cpServer: http.Server;
  let gwServer: http.Server;
  let webServer: http.Server;
  let baseUrl: string;

  test.beforeAll(async () => {
    dbConn = await createPgliteTestDatabase();
    const redis = new InMemoryRedisClient();
    const logger = createLogger({ service: 'e2e-test', level: 'silent' });

    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'e2e-kid-groups';
    jwk.alg = 'RS256';
    const localJwks = createLocalJWKSet({ keys: [jwk] });
    const clientId = 'e2e-client.apps.googleusercontent.com';

    let cpPort = 0;
    let gwPort = 0;
    let webPort = 0;

    const e2eOidcProvider: GoogleOidcProvider = {
      buildAuthUrl({ state }) {
        // Simulates Google approving and redirecting straight back to callback with code & state
        return `http://127.0.0.1:${webPort}/api/cp/auth/google/callback?code=e2e-code&state=${encodeURIComponent(state)}`;
      },
      async exchangeAndVerifyIdToken({ expectedNonce }) {
        const jwt = await new SignJWT({
          sub: 'e2e-google-sub-groups',
          email: 'e2e.groups@example.com',
          email_verified: true,
          name: 'E2E Groups Admin',
          picture: '',
          nonce: expectedNonce,
        })
          .setProtectedHeader({ alg: 'RS256', kid: 'e2e-kid-groups' })
          .setIssuer('https://accounts.google.com')
          .setAudience(clientId)
          .setIssuedAt()
          .setExpirationTime('10m')
          .sign(privateKey);

        return verifyGoogleIdToken(jwt, {
          clientId,
          expectedNonce,
          getKey: localJwks,
        });
      },
    };

    webServer = http.createServer(async (req, res) => {
      try {
        const reqPath = (req.url ?? '/').split('?')[0] ?? '/';
        if (reqPath.startsWith('/api/cp')) {
          await proxyRequest(req, res, `http://127.0.0.1:${cpPort}`);
          return;
        }
        if (reqPath.startsWith('/v1')) {
          await proxyRequest(req, res, `http://127.0.0.1:${gwPort}`);
          return;
        }

        let relative = reqPath.replace(/^\/+/, '');
        if (!relative || relative === '') relative = 'index.html';
        let filePath = path.join(DASHBOARD_DIST_DIR, relative);

        try {
          const st = await fs.stat(filePath);
          if (st.isDirectory()) {
            filePath = path.join(filePath, 'index.html');
          }
        } catch {
          filePath = path.join(DASHBOARD_DIST_DIR, 'index.html');
        }

        const ext = path.extname(filePath);
        const contentType = MIME_BY_EXT[ext] ?? 'application/octet-stream';
        const fileContent = await fs.readFile(filePath);
        res.setHeader('Content-Type', contentType);
        res.statusCode = 200;
        res.end(fileContent);
      } catch (err) {
        res.statusCode = 500;
        res.end(`Internal Error: ${err instanceof Error ? err.message : String(err)}`);
      }
    });

    await new Promise<void>((resolve) => {
      webServer.listen(0, '127.0.0.1', () => {
        webPort = (webServer.address() as { port: number }).port;
        baseUrl = `http://127.0.0.1:${webPort}`;
        resolve();
      });
    });

    const kekKeyring = buildKekKeyring('e2e-master-kek-must-be-at-least-32-chars-long!', {}, 1);
    const fingerprintKeyring = buildFingerprintKeyring(
      'e2e-fingerprint-secret-must-be-at-least-32-chars!',
      {},
      1,
    );

    const cpApp = createControlPlaneApp({
      config: {
        nodeEnv: 'test',
        port: 0,
        databaseUrl: 'pglite',
        redisUrl: 'memory',
        appOrigin: baseUrl,
        corsOrigins: [baseUrl],
        sessionSecret: 'e2e-session-secret-min-32-chars!!',
        apiKeyPepper: 'e2e-api-key-pepper-min-32-chars!!',
        oauthTxSecret: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        cookieSecure: false,
        googleClientId: clientId,
        googleClientSecret: 'mock-google-client-secret',
        googleRedirectUri: `${baseUrl}/api/cp/auth/google/callback`,
        masterKek: 'e2e-master-kek-must-be-at-least-32-chars-long!',
        masterKekVersion: 1,
        credentialFingerprintSecret: 'e2e-fingerprint-secret-must-be-at-least-32-chars!',
        credentialFingerprintCurrentVersion: 1,
        kekKeyring,
        fingerprintKeyring,
      },
      dbConn,
      redis,
      logger,
      oidcProvider: e2eOidcProvider,
      disableRateLimit: true,
    });

    const gwApp = createGatewayApp({
      config: {
        nodeEnv: 'test',
        port: 0,
        databaseUrl: 'pglite',
        redisUrl: 'memory',
        apiKeyPepper: 'e2e-api-key-pepper-min-32-chars!!',
        masterKek: 'e2e-master-kek-must-be-at-least-32-chars-long!',
        masterKekVersion: 1,
        kekKeyring,
      },
      dbConn,
      redis,
      logger,
    });

    cpServer = http.createServer(cpApp);
    gwServer = http.createServer(gwApp);

    await new Promise<void>((resolve) => {
      cpServer.listen(0, '127.0.0.1', () => {
        cpPort = (cpServer.address() as { port: number }).port;
        resolve();
      });
    });

    await new Promise<void>((resolve) => {
      gwServer.listen(0, '127.0.0.1', () => {
        gwPort = (gwServer.address() as { port: number }).port;
        resolve();
      });
    });
  });

  test.afterAll(async () => {
    await new Promise<void>((resolve) => webServer?.close(() => resolve()));
    await new Promise<void>((resolve) => gwServer?.close(() => resolve()));
    await new Promise<void>((resolve) => cpServer?.close(() => resolve()));
    await dbConn?.close().catch(() => undefined);
  });

  test('completes full flow: Google login -> create project -> add credential -> create group -> assign credential', async ({
    page,
  }) => {
    // 1. Visit Login page and sign in with Google
    await page.goto(`${baseUrl}/login`);
    await expect(page.getByTestId('login-page-google-btn')).toBeVisible();
    await page.getByTestId('login-page-google-btn').click();

    // 2. Navigated to Projects dashboard
    await expect(page).toHaveURL(`${baseUrl}/projects`);
    await expect(page.getByRole('heading', { name: /Projects/i })).toBeVisible();

    // 3. Create a new project
    await page.getByTestId('projects-new-btn').click();
    await page.getByTestId('project-name-input').fill('E2E Routing Project');
    await page.getByTestId('create-project-submit-btn').click();

    // Verify project appears in list
    const projectCard = page.locator('div', { hasText: 'E2E Routing Project' }).first();
    await expect(projectCard).toBeVisible();

    // 4. Navigate into Project detail page
    await page.getByRole('link', { name: /Manage Keys/i }).first().click();
    await expect(page.getByRole('heading', { name: 'E2E Routing Project' })).toBeVisible();

    // 5. Verify the 3 tabs are rendered
    await expect(page.getByRole('button', { name: /NOVA API Keys/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /API Groups/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Provider Credentials Vault/i })).toBeVisible();

    // 6. Switch to Provider Credentials Vault tab
    await page.getByRole('button', { name: /Provider Credentials Vault/i }).click();
    await expect(page.getByRole('heading', { name: 'Provider Credentials Vault' })).toBeVisible();

    // 7. Click Add Credential
    await page.getByRole('button', { name: /Add Credential/i }).first().click();
    await expect(page.getByRole('heading', { name: 'Add Provider Credential' })).toBeVisible();

    // Fill in credential form
    await page.getByPlaceholder(/Gemini 2.5 Flash Production Key/i).fill('E2E Primary Key');
    await page.getByPlaceholder(/Paste your provider API key/i).fill('AIzaSyMockE2EKey1234567890');
    // Uncheck live validation to avoid external HTTP call in mock E2E
    const validateCheckbox = page.locator('input[type="checkbox"]');
    if (await validateCheckbox.count() > 0 && await validateCheckbox.isChecked()) {
      await validateCheckbox.uncheck();
    }
    await page.getByRole('button', { name: /Save Credential/i }).click();

    // Verify credential appears in table
    await expect(page.getByText('E2E Primary Key')).toBeVisible();
    await expect(page.getByText('AIzaSy...7890')).toBeVisible();
    await expect(page.getByRole('button', { name: 'active' })).toBeVisible();

    // 8. Switch to API Groups tab
    await page.getByRole('button', { name: /API Groups/i }).click();
    await expect(page.getByRole('heading', { name: 'API Groups', exact: true })).toBeVisible();

    // Click Create API Group
    await page.getByRole('button', { name: /Create API Group/i }).first().click();
    await expect(page.getByRole('heading', { name: 'Create API Group' })).toBeVisible();

    await page.getByPlaceholder(/Primary Production Pool/i).fill('Production Hybrid Group');
    await page.getByRole('button', { name: 'Create Group' }).click();

    // Verify group created with Empty Pool badge
    await expect(page.getByText('Production Hybrid Group')).toBeVisible();
    await expect(page.getByText('Empty Pool')).toBeVisible();

    // 9. Assign the credential to the group
    await page.getByRole('button', { name: /Assign Credential/i }).first().click();
    await expect(page.getByRole('heading', { name: 'Assign Credential to Group' })).toBeVisible();

    // Select the credential from dropdown (index 1 is the first real credential)
    await page.locator('select').selectOption({ index: 1 });
    await page.getByRole('button', { name: /Assign Credential/i }).last().click();

    // Verify group composition updates to Same-Provider Pool
    await expect(page.getByText('Same-Provider Pool')).toBeVisible();
    await expect(page.getByText('Assigned Credentials (1)')).toBeVisible();

    // 10. Switch back to NOVA API Keys tab and issue a new Project Key
    await page.getByRole('button', { name: /NOVA API Keys/i }).click();
    await page.getByTestId('new-key-name-input').fill('E2E Client Key');
    await page.getByTestId('issue-key-submit-btn').click();
    await expect(page.getByTestId('one-time-key-reveal')).toBeVisible();
    await expect(page.getByTestId('revealed-plaintext-key')).toContainText('nova_pk_live_');

    // 11. Test Simple Mode vs Advanced Mode UI Switcher
    await expect(page.getByTestId('mode-toggle-simple')).toBeVisible();
    await expect(page.getByTestId('mode-toggle-advanced')).toBeVisible();
    await page.getByTestId('mode-toggle-advanced').click();
    await expect(page.getByTestId('mode-toggle-advanced')).toHaveClass(/bg-indigo-500\/20/);
    await page.getByTestId('mode-toggle-simple').click();
    await expect(page.getByTestId('mode-toggle-simple')).toHaveClass(/bg-cyan-500\/20/);

    // 12. Navigate to Playground
    await page.getByRole('link', { name: /Playground/i }).first().click();
    await expect(page).toHaveURL(`${baseUrl}/playground`);
    await expect(page.getByRole('heading', { name: /AI Gateway Playground/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Run Request/i })).toBeVisible();

    // Verify Playground Quick Prompts and Code tabs
    await expect(page.getByRole('button', { name: 'CURL' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'JS' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'PYTHON' })).toBeVisible();

    // 13. Navigate to Gateway Requests log
    await page.getByRole('link', { name: /Requests/i }).first().click();
    await expect(page).toHaveURL(`${baseUrl}/requests`);
    await expect(page.getByRole('heading', { name: /Gateway Request Logs/i })).toBeVisible();

    // 14. Navigate to Usage analytics
    await page.getByRole('link', { name: /Usage/i }).first().click();
    await expect(page).toHaveURL(`${baseUrl}/usage`);
    await expect(page.getByRole('heading', { name: /Usage & Analytics/i })).toBeVisible();
  });
});
