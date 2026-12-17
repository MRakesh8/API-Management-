import { z } from 'zod';
import {
  buildFingerprintKeyring,
  buildKekKeyring,
  type CredentialFingerprintKeyring,
  type KekKeyring,
} from '@nova/security';

export const DEV_DEFAULT_MASTER_KEK = 'nova-master-kek-must-be-at-least-32-bytes-long!';
export const DEV_DEFAULT_FINGERPRINT_SECRET = 'nova-credential-fingerprint-secret-32b!';

const KNOWN_INSECURE_SECRETS = new Set([
  DEV_DEFAULT_MASTER_KEK,
  DEV_DEFAULT_FINGERPRINT_SECRET,
  'dev-session-secret-change-me-at-least-32-chars-long',
  'dev-api-key-pepper-change-me-at-least-32-chars-long',
  'change-me-in-production-at-least-32-chars',
]);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).optional(),
    CONTROL_PLANE_PORT: z.coerce.number().int().min(1).max(65535).optional(),
    CONTROL_PLANE_DATABASE_URL: z.string().min(1).optional(),
    DATABASE_URL: z.string().min(1).optional(),
    REDIS_URL: z.string().min(1),
    APP_ORIGIN: z.string().url().default('http://localhost:5173'),
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    SESSION_SECRET: z.string().min(32),
    API_KEY_PEPPER: z.string().min(32),
    OAUTH_TX_SECRET: z.string().min(32),
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    GOOGLE_CLIENT_ID: z.string().min(1),
    GOOGLE_CLIENT_SECRET: z.string().min(1),
    GOOGLE_REDIRECT_URI: z.string().url(),
    MASTER_KEK: z.string().min(32).optional(),
    MASTER_KEK_VERSION: z.coerce.number().int().min(1).default(1),
    CREDENTIAL_FINGERPRINT_SECRET: z.string().min(32).optional(),
    CREDENTIAL_FINGERPRINT_CURRENT_VERSION: z.coerce.number().int().min(1).default(1),
    HEALTH_MONITOR_ENABLED: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? true : v === 'true')),
    HEALTH_CHECK_INTERVAL_MS: z.coerce.number().int().min(1000).default(60_000),
    HEALTH_PROBE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(8_000),
  })
  .refine((data) => Boolean(data.CONTROL_PLANE_DATABASE_URL ?? data.DATABASE_URL), {
    message: 'CONTROL_PLANE_DATABASE_URL (or DATABASE_URL in dev/test) is required.',
    path: ['CONTROL_PLANE_DATABASE_URL'],
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (!data.MASTER_KEK) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['MASTER_KEK'],
          message: 'MASTER_KEK is strictly required in production and must be at least 32 characters.',
        });
      } else if (KNOWN_INSECURE_SECRETS.has(data.MASTER_KEK)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['MASTER_KEK'],
          message: 'MASTER_KEK cannot use the insecure development default key in production.',
        });
      }

      if (!data.CREDENTIAL_FINGERPRINT_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CREDENTIAL_FINGERPRINT_SECRET'],
          message:
            'CREDENTIAL_FINGERPRINT_SECRET is strictly required in production and must be at least 32 characters.',
        });
      } else if (KNOWN_INSECURE_SECRETS.has(data.CREDENTIAL_FINGERPRINT_SECRET)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CREDENTIAL_FINGERPRINT_SECRET'],
          message:
            'CREDENTIAL_FINGERPRINT_SECRET cannot use the insecure development default key in production.',
        });
      }
    }
  });

export interface ControlPlaneConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  redisUrl: string;
  appOrigin: string;
  corsOrigins: string[];
  sessionSecret: string;
  apiKeyPepper: string;
  oauthTxSecret: string;
  cookieSecure: boolean;
  googleClientId: string;
  googleClientSecret: string;
  googleRedirectUri: string;
  masterKek: string;
  masterKekVersion: number;
  credentialFingerprintSecret: string;
  credentialFingerprintCurrentVersion: number;
  kekKeyring: KekKeyring;
  fingerprintKeyring: CredentialFingerprintKeyring;
  healthMonitorEnabled: boolean;
  healthCheckIntervalMs: number;
  healthProbeTimeoutMs: number;
}

export function loadControlPlaneConfig(env: NodeJS.ProcessEnv = process.env): ControlPlaneConfig {
  const parsed = envSchema.parse(env);
  const databaseUrl = parsed.CONTROL_PLANE_DATABASE_URL ?? parsed.DATABASE_URL!;

  // Build versioned secret maps from env if present (e.g. MASTER_KEK_V2, etc.)
  const kekVersioned: Record<number, string> = {};
  const fpVersioned: Record<number, string> = {};
  for (const [key, val] of Object.entries(env)) {
    if (!val) continue;
    const kekMatch = /^MASTER_KEK_V(\d+)$/.exec(key);
    if (kekMatch) {
      kekVersioned[Number(kekMatch[1])] = val;
    }
    const fpMatch = /^CREDENTIAL_FINGERPRINT_SECRET_V(\d+)$/.exec(key);
    if (fpMatch) {
      fpVersioned[Number(fpMatch[1])] = val;
    }
  }

  const masterKek = parsed.MASTER_KEK ?? DEV_DEFAULT_MASTER_KEK;
  const credentialFingerprintSecret =
    parsed.CREDENTIAL_FINGERPRINT_SECRET ?? DEV_DEFAULT_FINGERPRINT_SECRET;

  const kekKeyring = buildKekKeyring(
    masterKek,
    kekVersioned,
    parsed.MASTER_KEK_VERSION,
  );

  const fingerprintKeyring = buildFingerprintKeyring(
    credentialFingerprintSecret,
    fpVersioned,
    parsed.CREDENTIAL_FINGERPRINT_CURRENT_VERSION,
  );

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.CONTROL_PLANE_PORT ?? parsed.PORT ?? 4000,
    databaseUrl,
    redisUrl: parsed.REDIS_URL,
    appOrigin: parsed.APP_ORIGIN,
    corsOrigins: parsed.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    sessionSecret: parsed.SESSION_SECRET,
    apiKeyPepper: parsed.API_KEY_PEPPER,
    oauthTxSecret: parsed.OAUTH_TX_SECRET,
    cookieSecure: parsed.COOKIE_SECURE ?? parsed.NODE_ENV === 'production',
    googleClientId: parsed.GOOGLE_CLIENT_ID,
    googleClientSecret: parsed.GOOGLE_CLIENT_SECRET,
    googleRedirectUri: parsed.GOOGLE_REDIRECT_URI,
    masterKek,
    masterKekVersion: parsed.MASTER_KEK_VERSION,
    credentialFingerprintSecret,
    credentialFingerprintCurrentVersion: parsed.CREDENTIAL_FINGERPRINT_CURRENT_VERSION,
    kekKeyring,
    fingerprintKeyring,
    healthMonitorEnabled: parsed.HEALTH_MONITOR_ENABLED,
    healthCheckIntervalMs: parsed.HEALTH_CHECK_INTERVAL_MS,
    healthProbeTimeoutMs: parsed.HEALTH_PROBE_TIMEOUT_MS,
  };
}
