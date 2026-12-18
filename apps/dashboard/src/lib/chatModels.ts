export interface SseUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ConsumeSseOptions {
  onDelta: (accumulatedText: string, chunkModel?: string) => void;
  onMetadata?: (meta: { id?: string; model?: string; usage?: SseUsage }) => void;
}

/**
 * Filters out specialized non-chat upstream models (TTS, image generation, live audio,
 * embeddings, robotics, computer-use, etc.) so chat/playground selectors only surface
 * text chat models compatible with /v1/chat/completions.
 */
export function isChatCapableModelId(modelId: string): boolean {
  const lower = modelId.toLowerCase().trim();
  if (!lower) return false;
  return !(
    lower.includes('-tts') ||
    lower.includes('-image') ||
    lower.includes('-live') ||
    lower.includes('native-audio') ||
    lower.includes('embedding') ||
    lower.includes('robotics') ||
    lower.includes('computer-use') ||
    lower.includes('transcribe') ||
    lower.includes('lyria') ||
    lower.includes('genie') ||
    lower.includes('nano-banana') ||
    lower.includes('deep-research') ||
    lower.includes('decision') ||
    lower.includes('antigravity') ||
    lower === 'aqa' ||
    lower.startsWith('gemma-')
  );
}

/**
 * Reads an OpenAI-compatible SSE stream from /v1/chat/completions, surfacing any
 * embedded SSE `{"error": ...}` payloads cleanly and flushing trailing buffered lines.
 */
export async function consumeChatSseStream(
  body: ReadableStream<Uint8Array>,
  options: ConsumeSseOptions,
): Promise<{ text: string; id?: string; model?: string; usage?: SseUsage }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';
  let lastId: string | undefined;
  let lastModel: string | undefined;
  let lastUsage: SseUsage | undefined;

  const processLine = (rawLine: string): boolean => {
    const line = rawLine.trim();
    if (!line || !line.startsWith('data:')) return false;
    const dataStr = line.slice(5).trim();
    if (dataStr === '[DONE]') return true;

    let parsed: {
      id?: string;
      model?: string;
      error?: { message?: string; code?: string };
      choices?: Array<{ delta?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    try {
      parsed = JSON.parse(dataStr);
    } catch {
      return false;
    }

    if (parsed.error) {
      throw new Error(parsed.error.message || parsed.error.code || 'Gateway streaming error.');
    }

    if (parsed.id) lastId = parsed.id;
    if (parsed.model) lastModel = parsed.model;

    const delta = parsed.choices?.[0]?.delta?.content;
    if (delta) {
      accumulated += delta;
      options.onDelta(accumulated, lastModel);
    }

    if (parsed.usage) {
      lastUsage = {
        promptTokens: parsed.usage.prompt_tokens ?? 0,
        completionTokens: parsed.usage.completion_tokens ?? 0,
        totalTokens: parsed.usage.total_tokens ?? 0,
      };
    }

    options.onMetadata?.({ id: lastId, model: lastModel, usage: lastUsage });
    return false;
  };

  let doneReading = false;
  while (!doneReading) {
    const { value, done } = await reader.read();
    doneReading = done;
    if (value) {
      buffer += decoder.decode(value, { stream: !done });
    } else if (done) {
      buffer += decoder.decode();
    }

    const lines = buffer.split('\n');
    buffer = done ? '' : (lines.pop() ?? '');

    for (const line of lines) {
      if (processLine(line)) {
        return { text: accumulated, id: lastId, model: lastModel, usage: lastUsage };
      }
    }
  }

  if (buffer.trim()) {
    processLine(buffer);
  }

  return { text: accumulated, id: lastId, model: lastModel, usage: lastUsage };
}
