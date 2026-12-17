import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { DatabaseConnection } from '@nova/database';
import type { Logger } from '@nova/observability';
import { getProviderAdapter, ProviderError, type StandardChatRequest } from '@nova/providers';
import type { NovaRedisCache } from '@nova/redis';
import type { GatewayConfig } from '../config.js';
import { withDecryptedCredential } from '../pipeline/credentialDecryptor.js';
import {
  AUTO_FALLBACK_MODELS,
  selectAutoProviderPool,
  selectCandidatePool,
  type CandidateCredential,
} from '../pipeline/credentialSelector.js';
import { GatewayError } from '../pipeline/errors.js';
import { resolveModel } from '../pipeline/modelResolver.js';
import { safeRecordGatewayRequest } from '../pipeline/requestLogger.js';
import { executeWithFailover } from '../pipeline/routingEngine.js';

export function createChatRoutes(deps: {
  config: GatewayConfig;
  dbConn: DatabaseConnection;
  cache: NovaRedisCache;
  logger: Logger;
  fetchImpl?: typeof fetch;
}): Router {
  const router = Router();

  router.post('/chat/completions', async (req: Request, res: Response): Promise<void> => {
    const startTime = Date.now();
    const requestId = `req_${crypto.randomUUID().replace(/-/g, '')}`;
    const auth = req.gatewayAuth!;
    const clientIpPrefix = req.ip ? req.ip.split('.').slice(0, 3).join('.') + '.0' : null;

    let providerSlug = 'unknown';
    let requestedModel = 'unknown';
    let resolvedModel = 'unknown';
    let selectedGroupId: string | null = null;
    let selectedCredentialId: string | null = null;
    let isStreaming = false;
    let hasStreamedChunks = false;
    const attemptedCredentialIds: string[] = [];
    let failoverReasonLogged: string | null = null;
    let retryCountLogged = 0;
    let circuitBreakerStatusLogged: string | null = null;

    // Client disconnect handler
    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const body = req.body as
        | (Partial<StandardChatRequest> & { max_tokens?: number; top_p?: number })
        | undefined;
      if (!body || typeof body !== 'object') {
        throw new GatewayError(400, 'INVALID_REQUEST', 'Request body must be a valid JSON object.');
      }

      requestedModel = body.model ?? '';
      if (!requestedModel || typeof requestedModel !== 'string' || requestedModel.trim().length === 0) {
        throw new GatewayError(400, 'INVALID_REQUEST', "The 'model' parameter is required.");
      }

      if (!Array.isArray(body.messages) || body.messages.length === 0) {
        throw new GatewayError(
          400,
          'INVALID_REQUEST',
          "Field 'messages' must be a non-empty array of chat messages.",
        );
      }

      for (const msg of body.messages) {
        if (!msg || typeof msg !== 'object' || typeof msg.content !== 'string') {
          throw new GatewayError(
            400,
            'INVALID_REQUEST',
            "Each message in 'messages' must contain a string 'content'.",
          );
        }
      }

      isStreaming = Boolean(body.stream);
      const requestedGroupId =
        typeof req.header('x-nova-group') === 'string'
          ? req.header('x-nova-group')!
          : typeof req.query['group'] === 'string'
            ? (req.query['group'] as string)
            : undefined;

      // 1. Resolve model & select candidate pool for intelligent routing & failover
      let candidates: CandidateCredential[];
      if (requestedModel.trim().toLowerCase() === 'auto') {
        const autoSelection = await selectAutoProviderPool(
          deps.dbConn.db,
          auth.projectId,
          requestedGroupId,
          5,
        );
        providerSlug = autoSelection.providerSlug;
        resolvedModel = autoSelection.resolvedModel;
        candidates = autoSelection.candidates;
      } else {
        const resolution = resolveModel(requestedModel);
        providerSlug = resolution.providerSlug;
        resolvedModel = resolution.resolvedModel;
        candidates = await selectCandidatePool(
          deps.dbConn.db,
          auth.projectId,
          providerSlug,
          requestedGroupId,
          5,
        );
      }

      // 2. Obtain Provider Adapter
      const adapter = getProviderAdapter(providerSlug);
      if (!adapter) {
        throw new GatewayError(
          500,
          'ADAPTER_NOT_FOUND',
          `No provider adapter registered for '${providerSlug}'.`,
        );
      }

      const rawTopP = body.topP ?? body.top_p;
      const rawMaxTokens = body.maxTokens ?? body.max_tokens;
      const isAutoModel = requestedModel.trim().toLowerCase() === 'auto';
      const autoModelQueue = isAutoModel
        ? (AUTO_FALLBACK_MODELS[providerSlug] ?? [resolvedModel])
        : [resolvedModel];

      const isModelAvailabilityError = (err: unknown): boolean => {
        if (!err || typeof err !== 'object') return false;
        const statusCode = (err as { statusCode?: number }).statusCode;
        const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
        return (
          statusCode === 404 ||
          ((statusCode === 400 || statusCode === 403) &&
            (msg.includes('no longer available') ||
              msg.includes('not found') ||
              msg.includes('deprecated') ||
              msg.includes('not supported')))
        );
      };

      const runWithModel = async (targetModel: string) => {
        const standardReq: StandardChatRequest = {
          model: targetModel,
          messages: body.messages!,
          temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
          topP: typeof rawTopP === 'number' ? rawTopP : undefined,
          maxTokens: typeof rawMaxTokens === 'number' ? rawMaxTokens : undefined,
          stream: isStreaming,
          stop: body.stop,
        };

        return executeWithFailover({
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
              'Gateway failover triggered to next eligible candidate',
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
                  return await adapter.execute({
                    apiKey: plainKey,
                    request: standardReq,
                    options: adapterOptions,
                  });
                } else {
                  let lastUsage: { promptTokens: number; completionTokens: number; totalTokens: number } | null = null;
                  const stream = adapter.executeStream({
                    apiKey: plainKey,
                    request: standardReq,
                    options: adapterOptions,
                  });

                  for await (const chunk of stream) {
                    if (abortController.signal.aborted) {
                      break;
                    }

                    if (!hasStreamedChunks) {
                      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
                      res.setHeader('Cache-Control', 'no-cache, no-transform');
                      res.setHeader('Connection', 'keep-alive');
                      res.setHeader('X-Accel-Buffering', 'no');
                      res.flushHeaders?.();
                      hasStreamedChunks = true;
                    }

                    if (chunk.usage) {
                      lastUsage = chunk.usage;
                    }

                    const ssePayload = {
                      id: chunk.id,
                      object: 'chat.completion.chunk',
                      created: chunk.created,
                      model: isAutoModel ? targetModel : requestedModel,
                      choices: [
                        {
                          index: 0,
                          delta: chunk.contentDelta ? { content: chunk.contentDelta } : {},
                          finish_reason: chunk.finishReason ?? null,
                        },
                      ],
                      usage: chunk.usage
                        ? {
                            prompt_tokens: chunk.usage.promptTokens,
                            completion_tokens: chunk.usage.completionTokens,
                            total_tokens: chunk.usage.totalTokens,
                          }
                        : null,
                    };

                    res.write(`data: ${JSON.stringify(ssePayload)}\n\n`);
                  }

                  if (hasStreamedChunks) {
                    res.write('data: [DONE]\n\n');
                    res.end();
                  }

                  return { isStreamComplete: true, lastUsage };
                }
              },
            );
          },
        });
      };

      let execution: Awaited<ReturnType<typeof runWithModel>> | undefined;
      let lastAutoErr: unknown = null;
      for (const candidateModel of autoModelQueue) {
        resolvedModel = candidateModel;
        try {
          execution = await runWithModel(candidateModel);
          break;
        } catch (err) {
          lastAutoErr = err;
          if (!isAutoModel || hasStreamedChunks || !isModelAvailabilityError(err)) {
            throw err;
          }
          deps.logger.warn(
            { providerSlug, rejectedModel: candidateModel, err: err instanceof Error ? err.message : String(err) },
            'Auto-routed model unavailable for credential; falling back to next candidate model',
          );
        }
      }
      if (!execution) {
        throw lastAutoErr ?? new GatewayError(502, 'UPSTREAM_ERROR', 'No available model succeeded.');
      }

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
          id: result.id,
          object: 'chat.completion',
          created: result.created,
          model: requestedModel.trim().toLowerCase() === 'auto' ? resolvedModel : requestedModel,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: result.content,
              },
              finish_reason: result.finishReason,
            },
          ],
          usage: result.usage
            ? {
                prompt_tokens: result.usage.promptTokens,
                completion_tokens: result.usage.completionTokens,
                total_tokens: result.usage.totalTokens,
              }
            : null,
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
        'Gateway chat request failed',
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
            message: errorMessage,
            type: errorCode,
            code: errorCode,
            requestId,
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
            message: errorMessage,
            type: errorCode,
            code: errorCode,
            requestId,
          },
        };
        res.write(`data: ${JSON.stringify(sseErrorPayload)}\n\n`);
        res.end();
      }
    }
  });

  return router;
}
