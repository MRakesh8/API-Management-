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
  ResponseTooLargeError,
  SsrBlockedError,
} from '../urlGuard.js';

const GEMINI_HOST = 'generativelanguage.googleapis.com';
const MAX_PAGES = 10;
const PER_PAGE_TIMEOUT_MS = 8_000;
const TOTAL_BUDGET_MS = 15_000;

interface GeminiModelItem {
  name?: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

interface GeminiListModelsResponse {
  models?: GeminiModelItem[];
  nextPageToken?: string;
}

interface GeminiErrorResponse {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: Array<{
      '@type'?: string;
      reason?: string;
      domain?: string;
      metadata?: Record<string, string>;
    }>;
  };
}

export class GeminiProviderDriver implements ProviderDriver {
  public readonly slug = 'gemini';
  public readonly displayName = 'Google Gemini';
  public readonly supportsValidation = true;

  async validateCredential(
    apiKey: string,
    options: ProviderValidationOptions = {},
  ): Promise<ProviderValidationResult> {
    const validatedAt = new Date().toISOString();
    const fetchFn = options.fetchImpl ?? fetch;
    const startTime = Date.now();
    const allDiscoveredModels: DiscoveredModel[] = [];
    const seenModelIds = new Set<string>();

    let nextPageToken: string | undefined = undefined;
    let pageCount = 0;

    try {
      while (pageCount < MAX_PAGES) {
        // Enforce overall multi-page discovery budget
        if (Date.now() - startTime > TOTAL_BUDGET_MS) {
          return {
            status: 'error',
            code: 'TIMEOUT',
            message: 'Model discovery exceeded total budget limit.',
            discoveredModels: allDiscoveredModels,
            validatedAt,
          };
        }

        pageCount += 1;
        const pageUrlStr = nextPageToken
          ? `https://${GEMINI_HOST}/v1beta/models?pageSize=100&pageToken=${encodeURIComponent(nextPageToken)}`
          : `https://${GEMINI_HOST}/v1beta/models?pageSize=100`;

        // 1. SSRF and DNS Pre-flight Check
        const safeUrl = await assertSafeProviderUrl(pageUrlStr, {
          allowHosts: [GEMINI_HOST],
          lookupFn: options.lookupFn,
        });

        // 2. Timeout and abort signal setup
        const pageTimeout = AbortSignal.timeout(PER_PAGE_TIMEOUT_MS);
        const combinedSignal = options.signal
          ? AbortSignal.any([options.signal, pageTimeout])
          : pageTimeout;

        // 3. Outbound request strictly with header auth and manual redirects
        const res = await fetchFn(safeUrl.toString(), {
          method: 'GET',
          headers: {
            'x-goog-api-key': apiKey.trim(),
            Accept: 'application/json',
          },
          redirect: 'manual',
          signal: combinedSignal,
        });

        // 4. Handle redirects
        if (res.status >= 300 && res.status < 400) {
          return {
            status: 'error',
            code: 'UPSTREAM_REDIRECT_BLOCKED',
            message: 'Upstream provider returned an unexpected HTTP redirect; request aborted.',
            validatedAt,
          };
        }

        // 5. Read capped response stream
        const responseText = await readStreamWithLimit(res, 1_048_576);

        // 6. Handle HTTP Status codes and classifications
        if (!res.ok) {
          return this.classifyErrorResponse(res.status, responseText, validatedAt);
        }

        // 7. Parse successful models payload
        let parsed: GeminiListModelsResponse;
        try {
          parsed = JSON.parse(responseText);
        } catch {
          return {
            status: 'error',
            code: 'MALFORMED_UPSTREAM_RESPONSE',
            message: 'Upstream returned invalid non-JSON content on 200 OK.',
            validatedAt,
          };
        }

        if (!parsed || !Array.isArray(parsed.models)) {
          return {
            status: 'error',
            code: 'MALFORMED_UPSTREAM_RESPONSE',
            message: 'Upstream 200 response missing models array.',
            validatedAt,
          };
        }

        for (const item of parsed.models) {
          if (!item.name) continue;
          const modelId = item.name.replace(/^models\//, '');
          if (seenModelIds.has(modelId)) continue;
          seenModelIds.add(modelId);

          const methods = Array.isArray(item.supportedGenerationMethods)
            ? item.supportedGenerationMethods
            : [];
          const supportsGenerateContent = methods.includes('generateContent');

          allDiscoveredModels.push({
            modelId,
            displayName: item.displayName || modelId,
            supportedGenerationMethods: methods,
            supportsGenerateContent,
            inputTokenLimit: item.inputTokenLimit,
            outputTokenLimit: item.outputTokenLimit,
          });
        }

        nextPageToken = parsed.nextPageToken;
        if (!nextPageToken) {
          break; // finished all available pages
        }
      }

      return {
        status: 'valid',
        code: 'VALID',
        message: `Key verified successfully. Discovered ${allDiscoveredModels.length} models.`,
        discoveredModels: allDiscoveredModels,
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
      if (err instanceof ResponseTooLargeError) {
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
        message: isTimeout
          ? 'Upstream provider request timed out.'
          : sanitizeProviderErrorMessage(errMsg),
        validatedAt,
      };
    }
  }

  private classifyErrorResponse(
    status: number,
    responseText: string,
    validatedAt: string,
  ): ProviderValidationResult {
    if (status === 401) {
      return {
        status: 'invalid',
        code: 'AUTH_INVALID',
        message: 'The provided API key is invalid or unauthorized.',
        validatedAt,
      };
    }

    let parsedError: GeminiErrorResponse | null = null;
    try {
      parsedError = JSON.parse(responseText);
    } catch {
      // Non-JSON error body (e.g. HTML or raw string from proxy/gateway)
      if (status === 403) {
        return {
          status: 'error',
          code: 'PERMISSION_OR_CONFIG_ERROR',
          message: 'Upstream returned HTTP 403 with non-JSON body.',
          validatedAt,
        };
      }
      return {
        status: 'error',
        code: 'UPSTREAM_UNAVAILABLE',
        message: `Upstream HTTP ${status} error.`,
        validatedAt,
      };
    }

    const errDetails = parsedError?.error?.details ?? [];
    const reasonCodes = errDetails
      .map((d) => d.reason)
      .filter((r): r is string => typeof r === 'string');
    const rawErrorMessage = parsedError?.error?.message ?? '';

    // Check for conclusive invalid key reasons
    const isConclusiveInvalid =
      reasonCodes.includes('API_KEY_INVALID') ||
      reasonCodes.includes('API_KEY_EXPIRED') ||
      /api key not valid/i.test(rawErrorMessage) ||
      /api key expired/i.test(rawErrorMessage);

    if (isConclusiveInvalid) {
      return {
        status: 'invalid',
        code: 'AUTH_INVALID',
        message: 'The provided API key is invalid or expired.',
        validatedAt,
      };
    }

    if (status === 403) {
      // Ambiguous permission, service disabled, referrer block, billing, or IP restrictions
      return {
        status: 'error',
        code: 'PERMISSION_OR_CONFIG_ERROR',
        message:
          sanitizeProviderErrorMessage(rawErrorMessage) ||
          'Upstream returned permission or API configuration restriction.',
        validatedAt,
      };
    }

    if (status === 429) {
      return {
        status: 'error',
        code: 'RATE_LIMITED',
        message: 'Upstream rate limit reached (HTTP 429).',
        validatedAt,
      };
    }

    if (status === 400) {
      return {
        status: 'error',
        code: 'MALFORMED_OR_AMBIGUOUS_ERROR',
        message: sanitizeProviderErrorMessage(rawErrorMessage) || 'Upstream HTTP 400 Bad Request.',
        validatedAt,
      };
    }

    return {
      status: 'error',
      code: 'UPSTREAM_UNAVAILABLE',
      message: sanitizeProviderErrorMessage(rawErrorMessage) || `Upstream returned HTTP ${status}.`,
      validatedAt,
    };
  }

  async checkHealth(
    apiKey: string,
    options: ProviderHealthCheckOptions = {},
  ): Promise<ProviderHealthCheckResult> {
    const checkedAt = new Date().toISOString();
    const fetchFn = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? 8000;
    const pingUrlStr = `https://${GEMINI_HOST}/v1beta/models?pageSize=1`;
    const startTime = Date.now();

    const lookupFn =
      options.lookupFn ??
      (options.fetchImpl ? async () => [{ address: '142.250.190.46', family: 4 }] : undefined);

    try {
      const safeUrl = await assertSafeProviderUrl(pingUrlStr, {
        allowHosts: [GEMINI_HOST],
        lookupFn,
      });

      const pageTimeout = AbortSignal.timeout(timeoutMs);
      const combinedSignal = options.signal
        ? AbortSignal.any([options.signal, pageTimeout])
        : pageTimeout;

      const res = await fetchFn(safeUrl.toString(), {
        method: 'GET',
        headers: {
          'x-goog-api-key': apiKey.trim(),
          Accept: 'application/json',
        },
        signal: combinedSignal,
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

      const bodyText = await readStreamWithLimit(res, 32 * 1024).catch(() => '');
      if (res.status === 401 || res.status === 403 || res.status === 400) {
        const isAuthOrKey =
          res.status === 401 ||
          bodyText.includes('API_KEY_INVALID') ||
          bodyText.includes('PERMISSION_DENIED') ||
          bodyText.includes('API key not valid') ||
          res.status === 403;
        if (isAuthOrKey) {
          return {
            status: 'unhealthy',
            latencyMs,
            httpStatus: res.status,
            failureClassification: 'auth_failure',
            errorMessage: 'Google Gemini authentication failed: invalid or unauthorized API key.',
            checkedAt,
          };
        }
      }

      if (res.status === 429) {
        return {
          status: 'degraded',
          latencyMs,
          httpStatus: 429,
          failureClassification: 'rate_limit',
          errorMessage: 'Google Gemini rate limit exceeded (HTTP 429).',
          checkedAt,
        };
      }

      if (res.status >= 500) {
        return {
          status: 'degraded',
          latencyMs,
          httpStatus: res.status,
          failureClassification: 'provider_outage',
          errorMessage: `Google Gemini service outage (HTTP ${res.status}).`,
          checkedAt,
        };
      }

      return {
        status: 'degraded',
        latencyMs,
        httpStatus: res.status,
        failureClassification: 'unknown',
        errorMessage: sanitizeProviderErrorMessage(`Google Gemini returned HTTP ${res.status}`),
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
          errorMessage: 'Health check probe timed out.',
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
