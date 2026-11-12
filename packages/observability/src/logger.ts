import pino, { type Logger, type LoggerOptions } from 'pino';

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers["x-goog-api-key"]',
  'req.headers["x-api-key"]',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.secret',
  '*.apiKey',
  '*.plaintext',
  '*.keyHash',
  '*.token',
  '*.sessionToken',
  '*.idToken',
  '*.accessToken',
  '*.refreshToken',
  '*.csrfToken',
  '*.csrfSecret',
  '*.encryptedSecret',
];

export interface CreateLoggerOptions {
  service: string;
  level?: string;
}

/**
 * Creates a structured JSON logger with automatic secret and header redaction.
 */
export function createLogger(options: CreateLoggerOptions): Logger {
  const pinoOptions: LoggerOptions = {
    level: options.level ?? process.env['LOG_LEVEL'] ?? 'info',
    base: {
      service: options.service,
    },
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  return pino(pinoOptions);
}

export type { Logger };
