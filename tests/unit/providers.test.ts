import { describe, expect, it } from 'vitest';
import {
  assertSafeProviderUrl,
  GeminiProviderDriver,
  isForbiddenIp,
  readStreamWithLimit,
  ResponseTooLargeError,
  SsrBlockedError,
} from '@nova/providers';

describe('Providers & URL Guard Security', () => {
  describe('isForbiddenIp', () => {
    it('detects forbidden IPv4 ranges', () => {
      expect(isForbiddenIp('127.0.0.1')).toBe(true);
      expect(isForbiddenIp('10.0.0.1')).toBe(true);
      expect(isForbiddenIp('172.16.0.1')).toBe(true);
      expect(isForbiddenIp('192.168.1.1')).toBe(true);
      expect(isForbiddenIp('169.254.169.254')).toBe(true);
      expect(isForbiddenIp('100.64.0.1')).toBe(true);
      expect(isForbiddenIp('0.0.0.0')).toBe(true);
      expect(isForbiddenIp('224.0.0.1')).toBe(true);
      expect(isForbiddenIp('8.8.8.8')).toBe(false);
      expect(isForbiddenIp('142.250.190.46')).toBe(false);
    });

    it('detects forbidden IPv6 ranges including IPv4-mapped IPv6', () => {
      expect(isForbiddenIp('::1')).toBe(true);
      expect(isForbiddenIp('::')).toBe(true);
      expect(isForbiddenIp('fc00::1')).toBe(true);
      expect(isForbiddenIp('fe80::1')).toBe(true);
      expect(isForbiddenIp('ff02::1')).toBe(true);
      expect(isForbiddenIp('::ffff:127.0.0.1')).toBe(true);
      expect(isForbiddenIp('::ffff:169.254.169.254')).toBe(true);
      expect(isForbiddenIp('::ffff:7f00:1')).toBe(true); // hex 127.0.0.1
      expect(isForbiddenIp('2001:4860:4860::8888')).toBe(false);
    });
  });

  describe('assertSafeProviderUrl', () => {
    it('allows valid HTTPS allowlisted host with public IP DNS result', async () => {
      const url = await assertSafeProviderUrl('https://generativelanguage.googleapis.com/v1beta/models', {
        lookupFn: async () => [{ address: '142.250.190.46', family: 4 }],
      });
      expect(url.hostname).toBe('generativelanguage.googleapis.com');
    });

    it('rejects HTTP protocol', async () => {
      await expect(
        assertSafeProviderUrl('http://generativelanguage.googleapis.com/v1beta/models'),
      ).rejects.toThrow(SsrBlockedError);
    });

    it('rejects userinfo credentials in URL', async () => {
      await expect(
        assertSafeProviderUrl('https://user:pass@generativelanguage.googleapis.com/v1beta/models'),
      ).rejects.toThrow(SsrBlockedError);
    });

    it('rejects non-allowlisted hostnames', async () => {
      await expect(
        assertSafeProviderUrl('https://evil.com/v1beta/models'),
      ).rejects.toThrow(SsrBlockedError);
      await expect(
        assertSafeProviderUrl('https://generativelanguage.googleapis.com.evil.com/v1beta/models'),
      ).rejects.toThrow(SsrBlockedError);
    });

    it('rejects IP literal hostnames', async () => {
      await expect(
        assertSafeProviderUrl('https://142.250.190.46/v1beta/models'),
      ).rejects.toThrow(SsrBlockedError);
    });

    it('rejects hostname resolving to loopback or private IP (DNS rebinding / SSRF)', async () => {
      await expect(
        assertSafeProviderUrl('https://generativelanguage.googleapis.com/v1beta/models', {
          lookupFn: async () => [{ address: '127.0.0.1', family: 4 }],
        }),
      ).rejects.toThrow(SsrBlockedError);

      await expect(
        assertSafeProviderUrl('https://generativelanguage.googleapis.com/v1beta/models', {
          lookupFn: async () => [{ address: '169.254.169.254', family: 4 }],
        }),
      ).rejects.toThrow(SsrBlockedError);
    });
  });

  describe('readStreamWithLimit', () => {
    it('reads standard response within limit', async () => {
      const res = new Response('{"status":"ok"}', {
        headers: { 'Content-Type': 'application/json' },
      });
      const text = await readStreamWithLimit(res, 1024);
      expect(text).toBe('{"status":"ok"}');
    });

    it('rejects oversized Content-Length immediately', async () => {
      const res = new Response('small', {
        headers: { 'Content-Length': '2000000' },
      });
      await expect(readStreamWithLimit(res, 1024)).rejects.toThrow(ResponseTooLargeError);
    });

    it('aborts chunked stream exceeding byte limit without Content-Length', async () => {
      const bigChunk = new Uint8Array(600).fill(65);
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(bigChunk);
          controller.enqueue(bigChunk); // 1200 bytes total > 1000 limit
          controller.close();
        },
      });
      const res = new Response(stream);
      await expect(readStreamWithLimit(res, 1000)).rejects.toThrow(ResponseTooLargeError);
    });
  });

  describe('GeminiProviderDriver', () => {
    const driver = new GeminiProviderDriver();
    const publicLookup = async () => [{ address: '142.250.190.46', family: 4 }];

    it('discovers models across multiple pages with generateContent parsing', async () => {
      let callCount = 0;
      const mockFetch: typeof fetch = async (input, init) => {
        callCount += 1;
        const urlStr = String(input);
        const headers = new Headers(init?.headers);
        expect(headers.get('x-goog-api-key')).toBe('valid-key');

        if (!urlStr.includes('pageToken=')) {
          // Page 1
          return new Response(
            JSON.stringify({
              models: [
                {
                  name: 'models/gemini-1.5-pro',
                  displayName: 'Gemini 1.5 Pro',
                  supportedGenerationMethods: ['generateContent', 'countTokens'],
                  inputTokenLimit: 2000000,
                  outputTokenLimit: 8192,
                },
              ],
              nextPageToken: 'page2-token',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        // Page 2
        return new Response(
          JSON.stringify({
            models: [
              {
                name: 'models/gemini-1.5-flash',
                displayName: 'Gemini 1.5 Flash',
                supportedGenerationMethods: ['generateContent'],
              },
              {
                name: 'models/text-embedding-004',
                displayName: 'Text Embedding 004',
                supportedGenerationMethods: ['embedContent'], // does not support generateContent
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      };

      const result = await driver.validateCredential('valid-key', {
        fetchImpl: mockFetch,
        lookupFn: publicLookup,
      });

      expect(callCount).toBe(2);
      expect(result.status).toBe('valid');
      expect(result.code).toBe('VALID');
      expect(result.discoveredModels).toHaveLength(3);

      const pro = result.discoveredModels?.find((m) => m.modelId === 'gemini-1.5-pro');
      expect(pro?.supportsGenerateContent).toBe(true);
      expect(pro?.inputTokenLimit).toBe(2000000);

      const embed = result.discoveredModels?.find((m) => m.modelId === 'text-embedding-004');
      expect(embed?.supportsGenerateContent).toBe(false);
    });

    it('classifies HTTP 401 as confirmed invalid auth', async () => {
      const mockFetch: typeof fetch = async () =>
        new Response(JSON.stringify({ error: { message: 'API key not valid' } }), {
          status: 401,
        });

      const res = await driver.validateCredential('bad-key', {
        fetchImpl: mockFetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('invalid');
      expect(res.code).toBe('AUTH_INVALID');
    });

    it('classifies HTTP 400/403 with conclusive API_KEY_INVALID reason as invalid', async () => {
      const mockFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: 'API key not valid. Please pass a valid API key.',
              details: [{ reason: 'API_KEY_INVALID' }],
            },
          }),
          { status: 400 },
        );

      const res = await driver.validateCredential('bad-key', {
        fetchImpl: mockFetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('invalid');
      expect(res.code).toBe('AUTH_INVALID');
    });

    it('classifies ambiguous HTTP 403 (SERVICE_DISABLED or IP block) as error, NOT invalid', async () => {
      const mockFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 403,
              message: 'Generative Language API has not been used in project 123 before or it is disabled.',
              details: [{ reason: 'SERVICE_DISABLED' }],
            },
          }),
          { status: 403 },
        );

      const res = await driver.validateCredential('service-disabled-key', {
        fetchImpl: mockFetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('error');
      expect(res.code).toBe('PERMISSION_OR_CONFIG_ERROR');
    });

    it('classifies HTTP 429 as RATE_LIMITED error', async () => {
      const mockFetch: typeof fetch = async () =>
        new Response(JSON.stringify({ error: { message: 'Resource exhausted' } }), {
          status: 429,
        });

      const res = await driver.validateCredential('rate-limited-key', {
        fetchImpl: mockFetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('error');
      expect(res.code).toBe('RATE_LIMITED');
    });

    it('classifies HTTP 302 redirect as UPSTREAM_REDIRECT_BLOCKED error', async () => {
      const mockFetch: typeof fetch = async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://evil.com' },
        });

      const res = await driver.validateCredential('key', {
        fetchImpl: mockFetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('error');
      expect(res.code).toBe('UPSTREAM_REDIRECT_BLOCKED');
    });

    it('classifies malformed JSON on 200 as MALFORMED_UPSTREAM_RESPONSE', async () => {
      const mockFetch: typeof fetch = async () =>
        new Response('<html><body>Not JSON</body></html>', {
          status: 200,
        });

      const res = await driver.validateCredential('key', {
        fetchImpl: mockFetch,
        lookupFn: publicLookup,
      });

      expect(res.status).toBe('error');
      expect(res.code).toBe('MALFORMED_UPSTREAM_RESPONSE');
    });
  });
});
