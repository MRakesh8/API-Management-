import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    GATEWAY_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
    GATEWAY_DATABASE_URL: z.string().min(1).optional(),
    DATABASE_URL: z.string().min(1).optional(),
    REDIS_URL: z.string().min(1),
    API_KEY_PEPPER: z.string().min(32),
  })
  .refine((data) => Boolean(data.GATEWAY_DATABASE_URL ?? data.DATABASE_URL), {
    message: 'GATEWAY_DATABASE_URL (or DATABASE_URL in dev/test) is required.',
    path: ['GATEWAY_DATABASE_URL'],
  });

export interface GatewayConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  redisUrl: string;
  apiKeyPepper: string;
}

export function loadGatewayConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const parsed = envSchema.parse(env);
  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.GATEWAY_PORT,
    databaseUrl: parsed.GATEWAY_DATABASE_URL ?? parsed.DATABASE_URL!,
    redisUrl: parsed.REDIS_URL,
    apiKeyPepper: parsed.API_KEY_PEPPER,
  };
}
