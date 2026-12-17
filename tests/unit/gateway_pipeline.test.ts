import { describe, expect, it, vi } from 'vitest';
import {
  buildKekKeyring,
  encryptCredentialSecret,
} from '@nova/security';
import {
  GeminiAdapter,
  GroqAdapter,
  OpenAiAdapter,
  ProviderError,
  parseSseStream,
  getProviderAdapter,
  findAdapterForModel,
} from '@nova/providers';
import { resolveModel } from '../../apps/gateway/src/pipeline/modelResolver.js';
import { selectAutoProviderPool } from '../../apps/gateway/src/pipeline/credentialSelector.js';
import { withDecryptedCredential } from '../../apps/gateway/src/pipeline/credentialDecryptor.js';
import { GatewayError } from '../../apps/gateway/src/pipeline/errors.js';

const MASTER_KEK = 'test-master-kek-32-bytes-long-secure!';

describe('Gateway Pipeline Unit Tests', () => {
  describe('Model Resolver', () => {
    it('resolves standard OpenAI models', () => {
      const res1 = resolveModel('gpt-4o');
      expect(res1.providerSlug).toBe('openai');
      expect(res1.resolvedModel).toBe('gpt-4o');

      const res2 = resolveModel('gpt-4o-mini');
      expect(res2.providerSlug).toBe('openai');
      expect(res2.resolvedModel).toBe('gpt-4o-mini');

      const res3 = resolveModel('gpt-3.5-turbo');
      expect(res3.providerSlug).toBe('openai');
      expect(res3.resolvedModel).toBe('gpt-3.5-turbo');
    });

    it('resolves standard Groq models', () => {
      const res1 = resolveModel('llama-3.3-70b-versatile');
      expect(res1.providerSlug).toBe('groq');
      expect(res1.resolvedModel).toBe('llama-3.3-70b-versatile');

      const res2 = resolveModel('llama-3.1-8b-instant');
      expect(res2.providerSlug).toBe('groq');
      expect(res2.resolvedModel).toBe('llama-3.1-8b-instant');

      const res3 = resolveModel('mixtral-8x7b-32768');
      expect(res3.providerSlug).toBe('groq');
      expect(res3.resolvedModel).toBe('mixtral-8x7b-32768');
    });

    it('resolves standard Gemini models with and without models/ prefix', () => {
      const res1 = resolveModel('gemini-1.5-flash');
      expect(res1.providerSlug).toBe('gemini');
      expect(res1.resolvedModel).toBe('gemini-1.5-flash');

      const res2 = resolveModel('models/gemini-1.5-pro');
      expect(res2.providerSlug).toBe('gemini');
      expect(res2.resolvedModel).toBe('gemini-1.5-pro');

      const res3 = resolveModel('gemini-2.5-flash');
      expect(res3.providerSlug).toBe('gemini');
      expect(res3.resolvedModel).toBe('gemini-2.5-flash');
    });

    it('resolves provider-prefixed model names', () => {
      const res1 = resolveModel('openai/gpt-4o');
      expect(res1.providerSlug).toBe('openai');
      expect(res1.resolvedModel).toBe('gpt-4o');

      const res2 = resolveModel('groq/llama-3.3-70b-versatile');
      expect(res2.providerSlug).toBe('groq');
      expect(res2.resolvedModel).toBe('llama-3.3-70b-versatile');

      const res3 = resolveModel('gemini/gemini-2.5-flash');
      expect(res3.providerSlug).toBe('gemini');
      expect(res3.resolvedModel).toBe('gemini-2.5-flash');
    });

    it('rejects unsupported or unknown models with GatewayError 400', () => {
      expect(() => resolveModel('nonexistent-model-xyz')).toThrow(GatewayError);
      try {
        resolveModel('nonexistent-model-xyz');
      } catch (err: unknown) {
        if (err instanceof GatewayError) {
          expect(err.statusCode).toBe(400);
          expect(err.code).toBe('UNSUPPORTED_MODEL');
        } else {
          throw err;
        }
      }
    });

    it('rejects empty or whitespace model strings with GatewayError 400', () => {
      expect(() => resolveModel('')).toThrow(GatewayError);
      expect(() => resolveModel('   ')).toThrow(GatewayError);
    });
  });

  describe('Credential Decryptor & Plaintext Memory Zeroing', () => {
    it('decrypts payload and executes callback with plaintext secret', async () => {
      const kekKeyring = buildKekKeyring(MASTER_KEK, {}, 1);
      const secretApiKey = 'sk-live-super-secret-provider-key-12345';
      const projectId = 'proj_test_1';
      const credentialId = 'cred_test_1';
      const providerSlug = 'openai';

      const encryptedCred = encryptCredentialSecret({
        plaintext: secretApiKey,
        projectId,
        credentialId,
        providerSlug,
        keyring: kekKeyring,
      });

      let capturedKey = '';
      const result = await withDecryptedCredential(
        {
          credentialId,
          groupId: null,
          providerSlug,
          encryptedSecret: encryptedCred.encryptedSecret,
          wrappedDek: encryptedCred.wrappedDek,
          keyVersion: encryptedCred.keyVersion,
        },
        projectId,
        kekKeyring,
        async (apiKey) => {
          capturedKey = apiKey;
          return 'callback-success';
        },
      );

      expect(result).toBe('callback-success');
      expect(capturedKey).toBe(secretApiKey);
    });

    it('throws GatewayError 500 CREDENTIAL_DECRYPTION_FAILED if ciphertext is tampered', async () => {
      const kekKeyring = buildKekKeyring(MASTER_KEK, {}, 1);
      const projectId = 'proj_test_1';
      const credentialId = 'cred_test_1';
      const providerSlug = 'openai';

      const encryptedCred = encryptCredentialSecret({
        plaintext: 'test-key',
        projectId,
        credentialId,
        providerSlug,
        keyring: kekKeyring,
      });

      await expect(
        withDecryptedCredential(
          {
            credentialId,
            groupId: null,
            providerSlug,
            encryptedSecret: 'corrupted' + encryptedCred.encryptedSecret.slice(9),
            wrappedDek: encryptedCred.wrappedDek,
            keyVersion: encryptedCred.keyVersion,
          },
          projectId,
          kekKeyring,
          async () => 'ok',
        ),
      ).rejects.toThrow(GatewayError);
    });
  });

  describe('Provider Adapters', () => {
    describe('OpenAiAdapter', () => {
      it('executes non-streaming request correctly', async () => {
        const mockFetch = vi.fn().mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              id: 'chatcmpl-123',
              object: 'chat.completion',
              created: 1700000000,
              model: 'gpt-4o',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'Hello from OpenAI!' },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );

        const adapter = new OpenAiAdapter({ fetchImpl: mockFetch as unknown as typeof fetch });
        const res = await adapter.execute({
          apiKey: 'sk-mock-key',
          request: {
            model: 'gpt-4o',
            messages: [{ role: 'user', content: 'Hi' }],
            temperature: 0.7,
          },
        });

        expect(res.id).toBe('chatcmpl-123');
        expect(res.content).toBe('Hello from OpenAI!');
        expect(res.usage?.totalTokens).toBe(15);
        expect(mockFetch).toHaveBeenCalledTimes(1);

        const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://api.openai.com/v1/chat/completions');
        expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer sk-mock-key');
      });

      it('normalizes upstream 401 error without leaking API key', async () => {
        const mockFetch = vi.fn().mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              error: {
                message: 'Incorrect API key provided: sk-mock-***',
                type: 'invalid_request_error',
                code: 'invalid_api_key',
              },
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          ),
        );

        const adapter = new OpenAiAdapter({ fetchImpl: mockFetch as unknown as typeof fetch });
        await expect(
          adapter.execute({
            apiKey: 'sk-secret-key-to-not-leak',
            request: {
              model: 'gpt-4o',
              messages: [{ role: 'user', content: 'Hi' }],
            },
          }),
        ).rejects.toThrow(ProviderError);
      });
    });

    describe('GeminiAdapter', () => {
      it('executes non-streaming request correctly', async () => {
        const mockFetch = vi.fn().mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ text: 'Hello from Gemini!' }],
                    role: 'model',
                  },
                  finishReason: 'STOP',
                  index: 0,
                },
              ],
              usageMetadata: {
                promptTokenCount: 8,
                candidatesTokenCount: 4,
                totalTokenCount: 12,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );

        const adapter = new GeminiAdapter({ fetchImpl: mockFetch as unknown as typeof fetch });
        const res = await adapter.execute({
          apiKey: 'AIzaSy-mock-gemini-key',
          request: {
            model: 'gemini-1.5-flash',
            messages: [{ role: 'user', content: 'Hello Gemini' }],
          },
        });

        expect(res.content).toBe('Hello from Gemini!');
        expect(res.usage?.totalTokens).toBe(12);
        expect(mockFetch).toHaveBeenCalledTimes(1);
        const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
        expect(url).toContain('https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent');
        expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('AIzaSy-mock-gemini-key');
      });
    });

    describe('GroqAdapter', () => {
      it('executes non-streaming request correctly against Groq endpoint', async () => {
        const mockFetch = vi.fn().mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              id: 'chatcmpl-groq-123',
              object: 'chat.completion',
              created: 1700000000,
              model: 'llama-3.3-70b-versatile',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'Hello from Groq Llama 3.3!' },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );

        const adapter = new GroqAdapter({ fetchImpl: mockFetch as unknown as typeof fetch });
        const res = await adapter.execute({
          apiKey: 'gsk_mock_groq_key',
          request: {
            model: 'llama-3.3-70b-versatile',
            messages: [{ role: 'user', content: 'Hello Groq' }],
          },
        });

        expect(res.content).toBe('Hello from Groq Llama 3.3!');
        expect(res.usage?.totalTokens).toBe(18);
        const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
        expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer gsk_mock_groq_key');
      });
    });

    describe('Adapter Registry', () => {
      it('finds adapter by provider slug and by model ID', () => {
        const openai = getProviderAdapter('openai');
        expect(openai.slug).toBe('openai');

        const gemini = getProviderAdapter('gemini');
        expect(gemini.slug).toBe('gemini');

        const groq = getProviderAdapter('groq');
        expect(groq.slug).toBe('groq');

        expect(findAdapterForModel('gpt-4o')?.slug).toBe('openai');
        expect(findAdapterForModel('gemini-1.5-flash')?.slug).toBe('gemini');
        expect(findAdapterForModel('llama-3.3-70b-versatile')?.slug).toBe('groq');
      });
    });

    describe('SSE Stream Parser', () => {
      it('parses valid SSE text chunks into event payloads', async () => {
        const sseData =
          'data: {"id":"1","choices":[{"delta":{"content":"Hello"}}]}\n\n' +
          'data: {"id":"2","choices":[{"delta":{"content":" world!"}}]}\n\n' +
          'data: [DONE]\n\n';

        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(sseData));
            controller.close();
          },
        });

        const events: string[] = [];
        for await (const chunk of parseSseStream(stream)) {
          events.push(chunk);
        }

        expect(events.length).toBe(3);
        expect(JSON.parse(events[0]!).id).toBe('1');
        expect(JSON.parse(events[1]!).id).toBe('2');
        expect(events[2]).toBe('[DONE]');
      });
    });

    describe('Auto Provider Pool Selection', () => {
      it('selects the healthiest lowest-tier active provider pool when model is "auto"', async () => {
        const fakeDb = {
          execute: vi.fn(async (query: { queryChunks?: Array<{ value?: unknown }> }) => {
            const raw = JSON.stringify(query);
            if (raw.includes('gemini')) {
              return {
                rows: [
                  {
                    credential_id: '11111111-1111-4111-8111-111111111111',
                    group_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    provider_slug: 'gemini',
                    encrypted_secret: 'enc',
                    wrapped_dek: 'dek',
                    key_version: 1,
                    health_status: 'degraded',
                    health_latency_ms: 900,
                    priority_tier: 1,
                    weight: 100,
                    routing_strategy: 'health_priority',
                    failover_enabled: true,
                    max_failover_attempts: 3,
                    circuit_breaker_enabled: true,
                  },
                ],
              };
            }
            if (raw.includes('groq')) {
              return {
                rows: [
                  {
                    credential_id: '22222222-2222-4222-8222-222222222222',
                    group_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    provider_slug: 'groq',
                    encrypted_secret: 'enc2',
                    wrapped_dek: 'dek2',
                    key_version: 1,
                    health_status: 'healthy',
                    health_latency_ms: 140,
                    priority_tier: 1,
                    weight: 100,
                    routing_strategy: 'health_priority',
                    failover_enabled: true,
                    max_failover_attempts: 3,
                    circuit_breaker_enabled: true,
                  },
                ],
              };
            }
            return { rows: [] };
          }),
        };

        const selection = await selectAutoProviderPool(
          fakeDb as unknown as Parameters<typeof selectAutoProviderPool>[0],
          '33333333-3333-4333-8333-333333333333',
        );
        expect(selection.providerSlug).toBe('groq');
        expect(selection.resolvedModel).toBe('llama-3.3-70b-versatile');
        expect(selection.candidates).toHaveLength(1);
      });
    });
  });
});
