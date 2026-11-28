import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createPgliteTestDatabase, type DatabaseConnection } from '../../packages/database/dist/index.js';
import { createLogger } from '../../packages/observability/dist/index.js';
import { InMemoryRedisClient } from '../../packages/redis/dist/index.js';
import { verifyGoogleIdToken } from '../../packages/security/dist/index.js';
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
  const arrayBuf = await upstreamRes.arrayBuffer();
  res.end(Buffer.from(arrayBuf));
}

test.describe('Guest-First Navigation & Return-to-Action Browser Flow', () => {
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
    jwk.kid = 'e2e-kid';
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
          sub: 'e2e-google-sub-1',
          email: 'e2e.builder@example.com',
          email_verified: true,
          name: 'E2E Builder',
          picture: '',
          nonce: expectedNonce,
        })
          .setProtectedHeader({ alg: 'RS256', kid: 'e2e-kid' })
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

    const gwApp = createGatewayApp({
      config: {
        nodeEnv: 'test',
        port: 0,
        databaseUrl: 'pglite',
        redisUrl: 'memory',
        apiKeyPepper: 'e2e-api-key-pepper-at-least-32-characters-long',
      },
      dbConn,
      redis,
      logger,
    });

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

        const relPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
        let filePath = path.join(DASHBOARD_DIST_DIR, relPath);
        try {
          const stat = await fs.stat(filePath);
          if (stat.isDirectory()) {
            filePath = path.join(DASHBOARD_DIST_DIR, 'index.html');
          }
        } catch {
          filePath = path.join(DASHBOARD_DIST_DIR, 'index.html');
        }
        const ext = path.extname(filePath);
        res.setHeader('Content-Type', MIME_BY_EXT[ext] ?? 'application/octet-stream');
        const content = await fs.readFile(filePath);
        res.end(content);
      } catch (err) {
        res.statusCode = 500;
        res.end(err instanceof Error ? err.message : 'E2E server error');
      }
    });

    await new Promise<void>((resolve) => webServer.listen(0, '127.0.0.1', resolve));
    webPort = (webServer.address() as { port: number }).port;
    baseUrl = `http://127.0.0.1:${webPort}`;

    const cpApp = createControlPlaneApp({
      config: {
        nodeEnv: 'test',
        port: 0,
        databaseUrl: 'pglite',
        redisUrl: 'memory',
        appOrigin: baseUrl,
        corsOrigins: [baseUrl],
        sessionSecret: 'e2e-session-secret-at-least-32-characters-long',
        apiKeyPepper: 'e2e-api-key-pepper-at-least-32-characters-long',
        oauthTxSecret: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        cookieSecure: false,
        googleClientId: clientId,
        googleClientSecret: 'e2e-secret',
        googleRedirectUri: `${baseUrl}/api/cp/auth/google/callback`,
      },
      dbConn,
      redis,
      logger,
      oidcProvider: e2eOidcProvider,
      disableRateLimit: true,
    });

    cpServer = http.createServer(cpApp);
    gwServer = http.createServer(gwApp);

    await new Promise<void>((resolve) => cpServer.listen(0, '127.0.0.1', resolve));
    await new Promise<void>((resolve) => gwServer.listen(0, '127.0.0.1', resolve));

    cpPort = (cpServer.address() as { port: number }).port;
    gwPort = (gwServer.address() as { port: number }).port;
  });

  test.afterAll(async () => {
    webServer?.close();
    cpServer?.close();
    gwServer?.close();
    await dbConn?.close();
  });

  test('allows guest exploration, triggers Google login on Create Project, restores intended action, creates key, and logs out', async ({
    page,
  }) => {
    // 1. Public landing page loads without login redirect
    await page.goto(baseUrl);
    await expect(page).toHaveURL(`${baseUrl}/`);
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: /The Resilient AI Gateway for Production Workloads/i,
      }),
    ).toBeVisible();

    // 2. Public dashboard accessible without login and clearly marks demo data
    await page.getByTestId('hero-explore-btn').click();
    await expect(page).toHaveURL(`${baseUrl}/explore`);
    await expect(page.getByTestId('public-demo-banner')).toBeVisible();
    await expect(page.getByText('Gemini Primary Key #1 (Demo)')).toBeVisible();

    // 3. Public documentation accessible without login
    await page.getByRole('link', { name: 'API Docs' }).click();
    await expect(page).toHaveURL(`${baseUrl}/docs`);
    await expect(page.getByText('NOVA AI API HUB Integration Guide')).toBeVisible();

    // 4. Guest visits /projects directly -> blocked cleanly by guest gate without forced redirect
    await page.getByRole('link', { name: 'My Projects' }).click();
    await expect(page.getByTestId('projects-guest-gate')).toBeVisible();

    // 5. Clicking Create Project as guest triggers Google Sign-In modal
    await page.goto(baseUrl);
    await page.getByTestId('hero-create-project-btn').click();
    await expect(page.getByText('Sign in with Google to continue')).toBeVisible();

    // 6. Completing Google login returns user directly to /projects?action=create and opens form
    await page.getByTestId('google-signin-continue-btn').click();
    await expect(page).toHaveURL(`${baseUrl}/projects?action=create`);
    await expect(page.getByTestId('create-project-form')).toBeVisible();

    // 7. Create a project and issue a NOVA Project API Key
    await page.getByTestId('project-name-input').fill('E2E Gateway Project');
    await page.getByTestId('create-project-submit-btn').click();
    await expect(page.getByText('E2E Gateway Project')).toBeVisible();

    await page.getByRole('link', { name: 'Manage Keys' }).first().click();
    await page.getByTestId('new-key-name-input').fill('E2E Key One');
    await page.getByTestId('issue-key-submit-btn').click();

    await expect(page.getByTestId('one-time-key-reveal')).toBeVisible();
    await expect(page.getByTestId('one-time-key-reveal')).toContainText('nova_pk_live_');

    // 8. Logging out removes access to protected resources
    await page.getByTestId('logout-btn').click();
    await expect(page).toHaveURL(`${baseUrl}/`);
    await page.goto(`${baseUrl}/projects`);
    await expect(page.getByTestId('projects-guest-gate')).toBeVisible();
  });
});
