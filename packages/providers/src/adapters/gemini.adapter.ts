import { parseSseStream } from '../sse.js';
import {
  ProviderError,
  type ProviderAdapter,
  type ProviderAdapterOptions,
  type ProviderExecuteInput,
  type StandardChatResponse,
  type StandardStreamChunk,
} from '../types.js';

export class GeminiAdapter implements ProviderAdapter {
  public readonly slug = 'gemini';
  public readonly displayName = 'Google Gemini';
  private readonly defaultOptions?: ProviderAdapterOptions;

  constructor(defaultOptions?: ProviderAdapterOptions) {
    this.defaultOptions = defaultOptions;
  }

  supportsModel(model: string): boolean {
    const m = model.toLowerCase().trim();
    return m.includes('gemini') || m.startsWith('models/gemini');
  }

  private normalizeModelName(model: string): string {
    const trimmed = model.trim();
    if (trimmed.startsWith('models/')) {
      return trimmed.slice(7);
    }
    return trimmed;
  }

  private formatGeminiPayload(input: ProviderExecuteInput): Record<string, unknown> {
    const systemParts: Array<{ text: string }> = [];
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

    for (const msg of input.request.messages) {
      if (msg.role === 'system') {
        systemParts.push({ text: msg.content });
      } else if (msg.role === 'assistant') {
        contents.push({ role: 'model', parts: [{ text: msg.content }] });
      } else {
        contents.push({ role: 'user', parts: [{ text: msg.content }] });
      }
    }

    const payload: Record<string, unknown> = { contents };

    if (systemParts.length > 0) {
      payload['systemInstruction'] = { parts: systemParts };
    }

    const genConfig: Record<string, unknown> = {};
    if (input.request.temperature !== undefined) genConfig['temperature'] = input.request.temperature;
    if (input.request.topP !== undefined) genConfig['topP'] = input.request.topP;
    if (input.request.maxTokens !== undefined) genConfig['maxOutputTokens'] = input.request.maxTokens;
    if (input.request.stop !== undefined) {
      genConfig['stopSequences'] = Array.isArray(input.request.stop)
        ? input.request.stop
        : [input.request.stop];
    }

    if (Object.keys(genConfig).length > 0) {
      payload['generationConfig'] = genConfig;
    }

    return payload;
  }

  async execute(input: ProviderExecuteInput): Promise<StandardChatResponse> {
    const fetchFn = input.options?.fetchImpl ?? this.defaultOptions?.fetchImpl ?? fetch;
    const model = this.normalizeModelName(input.request.model);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    const payload = this.formatGeminiPayload(input);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), input.options?.timeoutMs ?? 60000);
    if (input.options?.signal) {
      if (input.options.signal.aborted) {
        controller.abort();
      } else {
        input.options.signal.addEventListener('abort', () => controller.abort(), { once: true });
      }
    }

    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': input.apiKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
        redirect: 'manual',
      });

      if (res.status >= 300 && res.status < 400) {
        throw new ProviderError(
          502,
          'UPSTREAM_REDIRECT_BLOCKED',
          'Upstream provider returned an unexpected redirect, which is blocked for security.',
        );
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => 'Upstream Gemini request failed');
        let errMsg = errText;
        let errCode = 'GEMINI_ERROR';
        try {
          const parsed = JSON.parse(errText) as { error?: { message?: string; status?: string; code?: number } };
          if (parsed.error?.message) errMsg = parsed.error.message;
          if (parsed.error?.status) errCode = parsed.error.status;
        } catch {
          // Keep raw text fallback
        }
        throw new ProviderError(res.status, errCode, errMsg);
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }>; role?: string };
          finishReason?: string;
        }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
        modelVersion?: string;
      };

      const candidate = data.candidates?.[0];
      const textParts = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      const finishReason = candidate?.finishReason?.toLowerCase() ?? 'stop';

      return {
        id: `gemini-${Date.now()}`,
        model: data.modelVersion ?? input.request.model,
        created: Math.floor(Date.now() / 1000),
        role: 'assistant',
        content: textParts,
        finishReason,
        usage: data.usageMetadata
          ? {
              promptTokens: data.usageMetadata.promptTokenCount ?? 0,
              completionTokens: data.usageMetadata.candidatesTokenCount ?? 0,
              totalTokens: data.usageMetadata.totalTokenCount ?? 0,
            }
          : null,
        rawResponse: data,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async *executeStream(input: ProviderExecuteInput): AsyncIterable<StandardStreamChunk> {
    const fetchFn = input.options?.fetchImpl ?? this.defaultOptions?.fetchImpl ?? fetch;
    const model = this.normalizeModelName(input.request.model);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;

    const payload = this.formatGeminiPayload(input);

    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': input.apiKey,
      },
      body: JSON.stringify(payload),
      signal: input.options?.signal,
      redirect: 'manual',
    });

    if (res.status >= 300 && res.status < 400) {
      throw new ProviderError(
        502,
        'UPSTREAM_REDIRECT_BLOCKED',
        'Upstream provider returned an unexpected redirect, which is blocked for security.',
      );
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => 'Upstream Gemini stream request failed');
      let errMsg = errText;
      let errCode = 'GEMINI_STREAM_ERROR';
      try {
        const parsed = JSON.parse(errText) as { error?: { message?: string; status?: string } };
        if (parsed.error?.message) errMsg = parsed.error.message;
        if (parsed.error?.status) errCode = parsed.error.status;
      } catch {
        // Fallback
      }
      throw new ProviderError(res.status, errCode, errMsg);
    }

    if (!res.body) {
      throw new ProviderError(500, 'NO_RESPONSE_BODY', 'Gemini response body is null');
    }

    for await (const dataStr of parseSseStream(res.body)) {
      try {
        const parsed = JSON.parse(dataStr) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
            finishReason?: string;
          }>;
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            totalTokenCount?: number;
          };
          modelVersion?: string;
        };

        const candidate = parsed.candidates?.[0];
        const textParts = candidate?.content?.parts?.map((p) => p.text ?? '').join('');
        const finishReason = candidate?.finishReason ? candidate.finishReason.toLowerCase() : null;

        yield {
          id: `gemini-chunk-${Date.now()}`,
          model: parsed.modelVersion ?? input.request.model,
          created: Math.floor(Date.now() / 1000),
          contentDelta: textParts,
          finishReason,
          usage: parsed.usageMetadata
            ? {
                promptTokens: parsed.usageMetadata.promptTokenCount ?? 0,
                completionTokens: parsed.usageMetadata.candidatesTokenCount ?? 0,
                totalTokens: parsed.usageMetadata.totalTokenCount ?? 0,
              }
            : null,
        };
      } catch {
        // Skip unparseable chunks
      }
    }
  }
}
