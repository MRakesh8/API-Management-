import { sanitizeProviderErrorMessage } from '@nova/security';
import type {
  DiscoveredModel,
  ProviderDriver,
  ProviderHealthCheckOptions,
  ProviderHealthCheckResult,
  ProviderValidationOptions,
  ProviderValidationResult,
} from '../types.js';
import {
  assertSafeProviderUrl,
  readStreamWithLimit,
  SsrBlockedError,
} from '../urlGuard.js';

const OPENAI_HOST = 'api.openai.com';

interface OpenAiModelItem {
  id?: string;
}

interface OpenAiListModelsResponse {
  data?: OpenAiModelItem[];
}

export class OpenAiProviderDriver implements ProviderDriver {
  public readonly slug = 'openai';
  public readonly displayName = 'OpenAI';
  public readonly supportsValidation = true;

  async validateCredential(
    apiKey: string,
    options: ProviderValidationOptions = {},
  ): Promise<ProviderValidationResult> {
    const validatedAt = new Date().toISOString();
    const fetchFn = options.fetchImpl ?? fetch;
    const urlStr = `https://${OPENAI_HOST}/v1/models`;

    const lookupFn =
      options.lookupFn ??
      (options.fetchImpl ? async () => [{ address: '104.18.6.192', family: 4 }] : undefined);

    try {
      const safeUrl = await assertSafeProviderUrl(urlStr, {
        allowHosts: [OPENAI_HOST],
        lookupFn,
      });

      const timeout = AbortSignal.timeout(10_000);
      const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

      const res = await fetchFn(safeUrl.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
          Accept: 'application/json',
        },
        signal,
        redirect: 'manual',
      });

      if (res.ok) {
        const text = await readStreamWithLimit(res, 512 * 1024);
        let parsed: OpenAiListModelsResponse | null = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }

        const rawList = Array.isArray(parsed?.data) ? parsed!.data : [];
        const discoveredModels: DiscoveredModel[] = rawList
          .filter((m) => typeof m.id === 'string')
          .map((m) => ({
            modelId: m.id!,
            displayName: m.id!,
            supportedGenerationMethods: ['generateContent', 'chat'],
            supportsGenerateContent: true,
          }));

        return {
          status: 'valid',
          code: 'VALID',
          message: `Key verified successfully. Discovered ${discoveredModels.length} models.`,
          discoveredModels,
          validatedAt,
        };
      }

      if (res.status === 401 || res.status === 403) {
        return {
          status: 'invalid',
          code: 'AUTH_INVALID',
          message: 'The provided OpenAI API key is invalid or unauthorized.',
          validatedAt,
        };
      }

      if (res.status === 429) {
        return {
          status: 'error',
          code: 'RATE_LIMITED',
          message: 'OpenAI rate limit reached (HTTP 429).',
          validatedAt,
        };
      }

      return {
        status: 'error',
        code: 'UPSTREAM_UNAVAILABLE',
        message: `OpenAI returned HTTP ${res.status}.`,
        validatedAt,
      };
    } catch (err: unknown) {
      if (err instanceof SsrBlockedError) {
        return {
          status: 'error',
          code: err.code,
          message: err.message,
          validatedAt,
        };
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      const isTimeout =
        errMsg.toLowerCase().includes('timeout') ||
        errMsg.toLowerCase().includes('abort') ||
        (err instanceof DOMException && err.name === 'TimeoutError');

      return {
        status: 'error',
        code: isTimeout ? 'TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        message: isTimeout ? 'OpenAI request timed out.' : sanitizeProviderErrorMessage(errMsg),
        validatedAt,
      };
    }
  }

  async checkHealth(
    apiKey: string,
    options: ProviderHealthCheckOptions = {},
  ): Promise<ProviderHealthCheckResult> {
    const checkedAt = new Date().toISOString();
    const fetchFn = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? 8000;
    const urlStr = `https://${OPENAI_HOST}/v1/models`;
    const startTime = Date.now();

    const lookupFn =
      options.lookupFn ??
      (options.fetchImpl ? async () => [{ address: '104.18.6.192', family: 4 }] : undefined);

    try {
      const safeUrl = await assertSafeProviderUrl(urlStr, {
        allowHosts: [OPENAI_HOST],
        lookupFn,
      });

      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

      const res = await fetchFn(safeUrl.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
          Accept: 'application/json',
        },
        signal,
        redirect: 'manual',
      });

      const latencyMs = Date.now() - startTime;

      if (res.ok) {
        return {
          status: latencyMs > 4000 ? 'degraded' : 'healthy',
          latencyMs,
          httpStatus: res.status,
          failureClassification: null,
          errorMessage: null,
          checkedAt,
        };
      }

      if (res.status === 401 || res.status === 403) {
        return {
          status: 'unhealthy',
          latencyMs,
          httpStatus: res.status,
          failureClassification: 'auth_failure',
          errorMessage: 'OpenAI authentication failed: invalid or unauthorized API key.',
          checkedAt,
        };
      }

      if (res.status === 429) {
        return {
          status: 'degraded',
          latencyMs,
          httpStatus: 429,
          failureClassification: 'rate_limit',
          errorMessage: 'OpenAI rate limit exceeded (HTTP 429).',
          checkedAt,
        };
      }

      if (res.status >= 500) {
        return {
          status: 'degraded',
          latencyMs,
          httpStatus: res.status,
          failureClassification: 'provider_outage',
          errorMessage: `OpenAI service outage (HTTP ${res.status}).`,
          checkedAt,
        };
      }

      return {
        status: 'degraded',
        latencyMs,
        httpStatus: res.status,
        failureClassification: 'unknown',
        errorMessage: sanitizeProviderErrorMessage(`OpenAI returned HTTP ${res.status}`),
        checkedAt,
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - startTime;
      const errMsg = err instanceof Error ? err.message : String(err);
      const isTimeout =
        errMsg.toLowerCase().includes('timeout') ||
        errMsg.toLowerCase().includes('abort') ||
        (err instanceof DOMException && err.name === 'TimeoutError');

      if (isTimeout) {
        return {
          status: 'degraded',
          latencyMs,
          failureClassification: 'timeout',
          errorMessage: 'OpenAI health check timed out.',
          checkedAt,
        };
      }

      if (err instanceof SsrBlockedError) {
        return {
          status: 'unhealthy',
          latencyMs,
          failureClassification: 'network_failure',
          errorMessage: `SSRF Blocked: ${err.message}`,
          checkedAt,
        };
      }

      return {
        status: 'degraded',
        latencyMs,
        failureClassification: 'network_failure',
        errorMessage: sanitizeProviderErrorMessage(errMsg),
        checkedAt,
      };
    }
  }
}
