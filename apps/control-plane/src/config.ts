import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    CONTROL_PLANE_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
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
  })
  .refine((data) => Boolean(data.CONTROL_PLANE_DATABASE_URL ?? data.DATABASE_URL), {
    message: 'CONTROL_PLANE_DATABASE_URL (or DATABASE_URL in dev/test) is required.',
    path: ['CONTROL_PLANE_DATABASE_URL'],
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
}

export function loadControlPlaneConfig(env: NodeJS.ProcessEnv = process.env): ControlPlaneConfig {
  const parsed = envSchema.parse(env);
  const databaseUrl = parsed.CONTROL_PLANE_DATABASE_URL ?? parsed.DATABASE_URL!;
  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.CONTROL_PLANE_PORT,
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
  };
}
