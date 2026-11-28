import { parseSseStream } from '../sse.js';
import {
  ProviderError,
  type ProviderAdapter,
  type ProviderAdapterOptions,
  type ProviderExecuteInput,
  type StandardChatResponse,
  type StandardStreamChunk,
} from '../types.js';

export class GroqAdapter implements ProviderAdapter {
  public readonly slug = 'groq';
  public readonly displayName = 'Groq';
  private readonly defaultOptions?: ProviderAdapterOptions;

  constructor(defaultOptions?: ProviderAdapterOptions) {
    this.defaultOptions = defaultOptions;
  }

  private readonly knownModels = new Set([
    'llama-3.3-70b-versatile',
    'llama-3.1-70b-versatile',
    'llama-3.1-8b-instant',
    'llama-3.2-1b-preview',
    'llama-3.2-3b-preview',
    'mixtral-8x7b-32768',
    'gemma2-9b-it',
    'deepseek-r1-distill-llama-70b',
  ]);

  supportsModel(model: string): boolean {
    const m = model.toLowerCase().trim();
    return (
      this.knownModels.has(m) ||
      m.startsWith('llama-') ||
      m.startsWith('mixtral-') ||
      m.startsWith('gemma') ||
      m.startsWith('deepseek-')
    );
  }

  async execute(input: ProviderExecuteInput): Promise<StandardChatResponse> {
    const fetchFn = input.options?.fetchImpl ?? this.defaultOptions?.fetchImpl ?? fetch;
    const url = 'https://api.groq.com/openai/v1/chat/completions';

    const payload: Record<string, unknown> = {
      model: input.request.model,
      messages: input.request.messages,
    };
    if (input.request.temperature !== undefined) payload['temperature'] = input.request.temperature;
    if (input.request.topP !== undefined) payload['top_p'] = input.request.topP;
    if (input.request.maxTokens !== undefined) payload['max_tokens'] = input.request.maxTokens;
    if (input.request.stop !== undefined) payload['stop'] = input.request.stop;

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
          Authorization: `Bearer ${input.apiKey}`,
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
        const errText = await res.text().catch(() => 'Upstream Groq request failed');
        let errMsg = errText;
        let errCode = 'GROQ_ERROR';
        try {
          const parsed = JSON.parse(errText) as { error?: { message?: string; code?: string; type?: string } };
          if (parsed.error?.message) errMsg = parsed.error.message;
          if (parsed.error?.code) errCode = parsed.error.code;
        } catch {
          // Keep raw text fallback
        }
        throw new ProviderError(res.status, errCode, errMsg);
      }

      const data = (await res.json()) as {
        id?: string;
        model?: string;
        created?: number;
        choices?: Array<{
          message?: { content?: string; role?: string };
          finish_reason?: string;
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

      const choice = data.choices?.[0];
      const content = choice?.message?.content ?? '';
      const finishReason = choice?.finish_reason ?? 'stop';

      return {
        id: data.id ?? `groq-${Date.now()}`,
        model: data.model ?? input.request.model,
        created: data.created ?? Math.floor(Date.now() / 1000),
        role: 'assistant',
        content,
        finishReason,
        usage: data.usage
          ? {
              promptTokens: data.usage.prompt_tokens ?? 0,
              completionTokens: data.usage.completion_tokens ?? 0,
              totalTokens: data.usage.total_tokens ?? 0,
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
    const url = 'https://api.groq.com/openai/v1/chat/completions';

    const payload: Record<string, unknown> = {
      model: input.request.model,
      messages: input.request.messages,
      stream: true,
    };
    if (input.request.temperature !== undefined) payload['temperature'] = input.request.temperature;
    if (input.request.topP !== undefined) payload['top_p'] = input.request.topP;
    if (input.request.maxTokens !== undefined) payload['max_tokens'] = input.request.maxTokens;
    if (input.request.stop !== undefined) payload['stop'] = input.request.stop;

    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.apiKey}`,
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
      const errText = await res.text().catch(() => 'Upstream Groq stream request failed');
      let errMsg = errText;
      let errCode = 'GROQ_STREAM_ERROR';
      try {
        const parsed = JSON.parse(errText) as { error?: { message?: string; code?: string } };
        if (parsed.error?.message) errMsg = parsed.error.message;
        if (parsed.error?.code) errCode = parsed.error.code;
      } catch {
        // Keep raw text fallback
      }
      throw new ProviderError(res.status, errCode, errMsg);
    }

    if (!res.body) {
      throw new ProviderError(500, 'NO_RESPONSE_BODY', 'Groq response body is null');
    }

    for await (const dataStr of parseSseStream(res.body)) {
      if (dataStr === '[DONE]') {
        return;
      }

      try {
        const parsed = JSON.parse(dataStr) as {
          id?: string;
          model?: string;
          created?: number;
          choices?: Array<{
            delta?: { content?: string };
            finish_reason?: string | null;
          }>;
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
          };
        };

        const choice = parsed.choices?.[0];
        yield {
          id: parsed.id ?? `groq-chunk-${Date.now()}`,
          model: parsed.model ?? input.request.model,
          created: parsed.created ?? Math.floor(Date.now() / 1000),
          contentDelta: choice?.delta?.content,
          finishReason: choice?.finish_reason,
          usage: parsed.usage
            ? {
                promptTokens: parsed.usage.prompt_tokens ?? 0,
                completionTokens: parsed.usage.completion_tokens ?? 0,
                totalTokens: parsed.usage.total_tokens ?? 0,
              }
            : null,
        };
      } catch {
        // Skip unparseable chunks
      }
    }
  }
}
