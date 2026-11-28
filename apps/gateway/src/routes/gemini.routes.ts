import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { DatabaseConnection } from '@nova/database';
import type { Logger } from '@nova/observability';
import { getProviderAdapter, ProviderError, type StandardChatRequest } from '@nova/providers';
import type { NovaRedisCache } from '@nova/redis';
import type { GatewayConfig } from '../config.js';
import { withDecryptedCredential } from '../pipeline/credentialDecryptor.js';
import { selectCandidatePool } from '../pipeline/credentialSelector.js';
import { GatewayError } from '../pipeline/errors.js';
import { safeRecordGatewayRequest } from '../pipeline/requestLogger.js';
import { executeWithFailover } from '../pipeline/routingEngine.js';

interface GeminiContentMessage {
  role?: string;
  parts?: Array<{ text?: string }>;
}

export function createGeminiRoutes(deps: {
  config: GatewayConfig;
  dbConn: DatabaseConnection;
  cache: NovaRedisCache;
  logger: Logger;
  fetchImpl?: typeof fetch;
}): Router {
  const router = Router();

  async function handleGeminiRequest(
    req: Request,
    res: Response,
    isStreaming: boolean,
  ): Promise<void> {
    const startTime = Date.now();
    const requestId = `req_${crypto.randomUUID().replace(/-/g, '')}`;
    const auth = req.gatewayAuth!;
    const clientIpPrefix = req.ip ? req.ip.split('.').slice(0, 3).join('.') + '.0' : null;

    const rawParam = req.params['model'];
    const modelStr = Array.isArray(rawParam) ? rawParam[0] : rawParam;
    const requestedModel: string =
      typeof modelStr === 'string' && modelStr.length > 0 ? modelStr : 'gemini-1.5-flash';
    const providerSlug = 'gemini';
    const resolvedModel: string = requestedModel.startsWith('models/')
      ? requestedModel.slice(7)
      : requestedModel;

    let selectedGroupId: string | null = null;
    let selectedCredentialId: string | null = null;
    let hasStreamedChunks = false;
    const attemptedCredentialIds: string[] = [];
    let failoverReasonLogged: string | null = null;
    let retryCountLogged = 0;
    let circuitBreakerStatusLogged: string | null = null;

    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) abortController.abort();
    });

    try {
      const body = req.body as {
        contents?: GeminiContentMessage[];
        systemInstruction?: { parts?: Array<{ text?: string }> };
        generationConfig?: {
          temperature?: number;
          topP?: number;
          maxOutputTokens?: number;
          stopSequences?: string[];
        };
      };

      if (!body || !Array.isArray(body.contents) || body.contents.length === 0) {
        throw new GatewayError(
          400,
          'INVALID_REQUEST',
          "Field 'contents' must be a non-empty array in Gemini native requests.",
        );
      }

      // Convert Gemini contents to standard messages for adapter
      const messages: StandardChatRequest['messages'] = [];
      if (body.systemInstruction?.parts) {
        const sysText = body.systemInstruction.parts.map((p) => p.text ?? '').join('');
        if (sysText) messages.push({ role: 'system', content: sysText });
      }

      for (const item of body.contents) {
        const role = item.role === 'model' ? 'assistant' : 'user';
        const text = item.parts?.map((p) => p.text ?? '').join('') ?? '';
        messages.push({ role, content: text });
      }

      const requestedGroupId =
        typeof req.header('x-nova-group') === 'string'
          ? req.header('x-nova-group')!
          : (req.query['group'] as string | undefined);

      // 1. Select candidate pool for intelligent routing & failover
      const candidates = await selectCandidatePool(
        deps.dbConn.db,
        auth.projectId,
        providerSlug,
        requestedGroupId,
        5,
      );

      const adapter = getProviderAdapter(providerSlug);
      if (!adapter) {
        throw new GatewayError(500, 'ADAPTER_NOT_FOUND', 'Gemini provider adapter not found.');
      }

      const standardReq: StandardChatRequest = {
        model: resolvedModel,
        messages,
        temperature: body.generationConfig?.temperature,
        topP: body.generationConfig?.topP,
        maxTokens: body.generationConfig?.maxOutputTokens,
        stop: body.generationConfig?.stopSequences,
        stream: isStreaming,
      };

      const execution = await executeWithFailover({
        candidates,
        cache: deps.cache,
        logger: deps.logger,
        abortSignal: abortController.signal,
        onFailover: (fromCandidate, toCandidate, err, attempt) => {
          if (hasStreamedChunks) {
            throw err;
          }
          if (!attemptedCredentialIds.includes(fromCandidate.credentialId)) {
            attemptedCredentialIds.push(fromCandidate.credentialId);
          }
          failoverReasonLogged = err instanceof Error ? err.message : String(err);
          retryCountLogged = attempt + 1;
          if (err instanceof Error && err.message.includes('Circuit breaker')) {
            circuitBreakerStatusLogged = 'open';
          }
          deps.logger.warn(
            {
              attempt,
              fromCredentialId: fromCandidate.credentialId,
              toCredentialId: toCandidate.credentialId,
              err: err instanceof Error ? err.message : String(err),
            },
            'Gemini gateway failover triggered to next eligible candidate',
          );
        },
        execute: async (candidate) => {
          selectedGroupId = candidate.groupId;
          selectedCredentialId = candidate.credentialId;
          if (!attemptedCredentialIds.includes(candidate.credentialId)) {
            attemptedCredentialIds.push(candidate.credentialId);
          }

          return await withDecryptedCredential(
            candidate,
            auth.projectId,
            deps.config.kekKeyring,
            async (plainKey) => {
              const adapterOptions = {
                fetchImpl: deps.fetchImpl,
                signal: abortController.signal,
                timeoutMs: 60000,
              };

              if (!isStreaming) {
                const result = await adapter.execute({
                  apiKey: plainKey,
                  request: standardReq,
                  options: adapterOptions,
                });

                return result;
              } else {
                let lastUsage: { promptTokens: number; completionTokens: number; totalTokens: number } | null = null;
                const stream = adapter.executeStream({
                  apiKey: plainKey,
                  request: standardReq,
                  options: adapterOptions,
                });

                for await (const chunk of stream) {
                  if (abortController.signal.aborted) break;

                  if (!hasStreamedChunks) {
                    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache, no-transform');
                    res.setHeader('Connection', 'keep-alive');
                    res.flushHeaders?.();
                    hasStreamedChunks = true;
                  }

                  if (chunk.usage) lastUsage = chunk.usage;

                  const geminiChunk = {
                    candidates: [
                      {
                        content: {
                          parts: [{ text: chunk.contentDelta ?? '' }],
                          role: 'model',
                        },
                        finishReason: chunk.finishReason ? chunk.finishReason.toUpperCase() : undefined,
                      },
                    ],
                    usageMetadata: chunk.usage
                      ? {
                          promptTokenCount: chunk.usage.promptTokens,
                          candidatesTokenCount: chunk.usage.completionTokens,
                          totalTokenCount: chunk.usage.totalTokens,
                        }
                      : undefined,
                    modelVersion: chunk.model,
                  };

                  res.write(`data: ${JSON.stringify(geminiChunk)}\n\n`);
                }

                if (hasStreamedChunks) {
                  res.end();
                }

                return { isStreamComplete: true, lastUsage };
              }
            },
          );
        },
      });

      const durationMs = Date.now() - startTime;
      selectedGroupId = execution.selectedCandidate.groupId;
      selectedCredentialId = execution.selectedCandidate.credentialId;

      if (!isStreaming) {
        const result = execution.result as import('@nova/providers').StandardChatResponse;
        void safeRecordGatewayRequest(deps.dbConn, deps.logger, {
          requestId,
          projectId: auth.projectId,
          keyId: auth.keyId,
          providerSlug,
          requestedModel,
          resolvedModel,
          groupId: selectedGroupId,
          credentialId: selectedCredentialId,
          status: 'success',
          httpStatus: 200,
          isStreaming: false,
          durationMs,
          inputTokens: result.usage?.promptTokens ?? null,
          outputTokens: result.usage?.completionTokens ?? null,
          totalTokens: result.usage?.totalTokens ?? null,
          errorCode: null,
          errorMessage: null,
          clientIpPrefix,
          retryCount: execution.retryCount,
          failoverReason: execution.failoverReason,
          circuitBreakerStatus: execution.circuitBreakerStatus,
          attemptedCredentials: execution.attemptedCredentialIds,
        });

        res.status(200).json({
          candidates: [
            {
              content: {
                parts: [{ text: result.content }],
                role: 'model',
              },
              finishReason: (result.finishReason || 'STOP').toUpperCase(),
            },
          ],
          usageMetadata: result.usage
            ? {
                promptTokenCount: result.usage.promptTokens,
                candidatesTokenCount: result.usage.completionTokens,
                totalTokenCount: result.usage.totalTokens,
              }
            : undefined,
          modelVersion: result.model,
        });
      } else {
        const streamResult = execution.result as {
          isStreamComplete: boolean;
          lastUsage: { promptTokens: number; completionTokens: number; totalTokens: number } | null;
        };
        void safeRecordGatewayRequest(deps.dbConn, deps.logger, {
          requestId,
          projectId: auth.projectId,
          keyId: auth.keyId,
          providerSlug,
          requestedModel,
          resolvedModel,
          groupId: selectedGroupId,
          credentialId: selectedCredentialId,
          status: 'success',
          httpStatus: 200,
          isStreaming: true,
          durationMs,
          inputTokens: streamResult.lastUsage?.promptTokens ?? null,
          outputTokens: streamResult.lastUsage?.completionTokens ?? null,
          totalTokens: streamResult.lastUsage?.totalTokens ?? null,
          errorCode: null,
          errorMessage: null,
          clientIpPrefix,
          retryCount: execution.retryCount,
          failoverReason: execution.failoverReason,
          circuitBreakerStatus: execution.circuitBreakerStatus,
          attemptedCredentials: execution.attemptedCredentialIds,
        });
      }
    } catch (err: unknown) {
      const durationMs = Date.now() - startTime;
      let statusCode = 500;
      let errorCode = 'INTERNAL_GATEWAY_ERROR';
      let errorMessage = 'An internal error occurred while processing the request.';
      const rawLogMessage = err instanceof Error ? err.message : 'Unknown internal gateway error';

      deps.logger.error(
        {
          err: {
            name: err instanceof Error ? err.name : 'UnknownError',
            message: rawLogMessage,
          },
          requestId,
        },
        'Gateway Gemini request failed',
      );

      const isGwErr =
        err instanceof GatewayError ||
        (typeof err === 'object' &&
          err !== null &&
          'statusCode' in err &&
          'code' in err &&
          (err as { name?: string }).name === 'GatewayError');
      const isProvErr =
        err instanceof ProviderError ||
        (typeof err === 'object' &&
          err !== null &&
          'statusCode' in err &&
          'code' in err &&
          (err as { name?: string }).name === 'ProviderError');

      if (isGwErr) {
        const gErr = err as { statusCode: number; code: string; message: string };
        statusCode = gErr.statusCode;
        errorCode = gErr.code;
        errorMessage = gErr.message;
      } else if (isProvErr) {
        const pErr = err as { statusCode: number; code: string; message: string };
        statusCode = pErr.statusCode;
        errorCode = pErr.code.startsWith('UPSTREAM_') ? pErr.code : `UPSTREAM_${pErr.code}`;
        errorMessage = pErr.message;
      }
      // For any generic or unhandled Error, errorMessage remains sanitized to prevent leaking DB/server internals

      void safeRecordGatewayRequest(deps.dbConn, deps.logger, {
        requestId,
        projectId: auth.projectId,
        keyId: auth.keyId,
        providerSlug,
        requestedModel,
        resolvedModel,
        groupId: selectedGroupId,
        credentialId: selectedCredentialId,
        status: 'error',
        httpStatus: statusCode,
        isStreaming,
        durationMs,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        errorCode,
        errorMessage: rawLogMessage,
        clientIpPrefix,
        retryCount: retryCountLogged,
        failoverReason: failoverReasonLogged,
        circuitBreakerStatus: circuitBreakerStatusLogged,
        attemptedCredentials:
          attemptedCredentialIds.length > 0
            ? attemptedCredentialIds
            : selectedCredentialId
            ? [selectedCredentialId]
            : null,
      });

      if (!res.headersSent && !isStreaming) {
        res.status(statusCode).json({
          error: {
            code: statusCode,
            message: errorMessage,
            status: errorCode,
          },
        });
      } else {
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.setHeader('Connection', 'keep-alive');
        }
        const sseErrorPayload = {
          error: {
            code: statusCode,
            message: errorMessage,
            status: errorCode,
            requestId,
          },
        };
        res.write(`data: ${JSON.stringify(sseErrorPayload)}\n\n`);
        res.end();
      }
    }
  }

  router.post('/models/*path', (req, res) => {
    const fullPath = (req.params as Record<string, string | string[]>)['path'];
    const pathStr = Array.isArray(fullPath) ? fullPath.join('/') : fullPath || '';

    if (pathStr.endsWith(':generateContent')) {
      const model = pathStr.slice(0, -':generateContent'.length);
      (req.params as Record<string, string | string[]>)['model'] = model;
      void handleGeminiRequest(req, res, false);
    } else if (pathStr.endsWith(':streamGenerateContent')) {
      const model = pathStr.slice(0, -':streamGenerateContent'.length);
      (req.params as Record<string, string | string[]>)['model'] = model;
      void handleGeminiRequest(req, res, true);
    } else {
      res.status(404).json({
        error: {
          code: 404,
          message: `Unsupported Gemini action in path: ${pathStr}. Supported actions are :generateContent and :streamGenerateContent`,
          status: 'NOT_FOUND',
        },
      });
    }
  });

  return router;
}
