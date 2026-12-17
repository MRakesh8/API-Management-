import { buildKekKeyring, type KekKeyring } from '@nova/security';
import { z } from 'zod';

export const DEV_DEFAULT_MASTER_KEK =
  'dev-master-kek-must-be-at-least-32-chars-long!';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).optional(),
    GATEWAY_PORT: z.coerce.number().int().min(1).max(65535).optional(),
    GATEWAY_DATABASE_URL: z.string().min(1).optional(),
    DATABASE_URL: z.string().min(1).optional(),
    REDIS_URL: z.string().min(1),
    API_KEY_PEPPER: z.string().min(32),
    CORS_ORIGINS: z.string().default('*'),
    MASTER_KEK: z.string().min(32).optional(),
    MASTER_KEK_VERSION: z.coerce.number().int().min(1).default(1),
  })
  .refine((data) => Boolean(data.GATEWAY_DATABASE_URL ?? data.DATABASE_URL), {
    message: 'GATEWAY_DATABASE_URL (or DATABASE_URL in dev/test) is required.',
    path: ['GATEWAY_DATABASE_URL'],
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (!data.MASTER_KEK || data.MASTER_KEK.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'MASTER_KEK is required in production and cannot be empty.',
          path: ['MASTER_KEK'],
        });
      } else if (data.MASTER_KEK === DEV_DEFAULT_MASTER_KEK) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'MASTER_KEK in production cannot use the development default key.',
          path: ['MASTER_KEK'],
        });
      }
    }
  });

export interface GatewayConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  redisUrl: string;
  apiKeyPepper: string;
  corsOrigins: string[];
  masterKek: string;
  masterKekVersion: number;
  kekKeyring: KekKeyring;
}

export function loadGatewayConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const parsed = envSchema.parse(env);
  const masterKek = parsed.MASTER_KEK ?? DEV_DEFAULT_MASTER_KEK;
  const masterKekVersion = parsed.MASTER_KEK_VERSION;
  const kekKeyring = buildKekKeyring(masterKek, {}, masterKekVersion);
  const corsOrigins =
    parsed.CORS_ORIGINS === '*'
      ? ['*']
      : parsed.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.GATEWAY_PORT ?? parsed.PORT ?? 4100,
    databaseUrl: parsed.GATEWAY_DATABASE_URL ?? parsed.DATABASE_URL!,
    redisUrl: parsed.REDIS_URL,
    apiKeyPepper: parsed.API_KEY_PEPPER,
    corsOrigins,
    masterKek,
    masterKekVersion,
    kekKeyring,
  };
}
