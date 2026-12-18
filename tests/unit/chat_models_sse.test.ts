import { describe, expect, it } from 'vitest';
import {
  consumeChatSseStream,
  isChatCapableModelId,
} from '../../apps/dashboard/src/lib/chatModels.js';

function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(encoder.encode(c));
      }
      controller.close();
    },
  });
}

describe('Chat Model Filtering & SSE Error Surface', () => {
  it('filters out non-chat TTS, image, embedding, live, and experimental utility models', () => {
    expect(isChatCapableModelId('gemini-3.5-flash-lite')).toBe(true);
    expect(isChatCapableModelId('gemini-3.5-flash')).toBe(true);
    expect(isChatCapableModelId('gemini-flash-latest')).toBe(true);
    expect(isChatCapableModelId('gemini-2.5-pro')).toBe(true);
    expect(isChatCapableModelId('gpt-4o-mini')).toBe(true);
    expect(isChatCapableModelId('llama-3.3-70b-versatile')).toBe(true);

    expect(isChatCapableModelId('gemini-2.5-flash-preview-tts')).toBe(false);
    expect(isChatCapableModelId('gemini-3.8-flash-lite-tts')).toBe(false);
    expect(isChatCapableModelId('gemini-2.5-flash-image')).toBe(false);
    expect(isChatCapableModelId('gemini-2.5-flash-native-audio-latest')).toBe(false);
    expect(isChatCapableModelId('gemini-embedding-001')).toBe(false);
    expect(isChatCapableModelId('gemini-robotics-er-2-preview')).toBe(false);
    expect(isChatCapableModelId('gemini-2.5-computer-use-preview-10-2025')).toBe(false);
    expect(isChatCapableModelId('lyria-3-pro-preview')).toBe(false);
    expect(isChatCapableModelId('nano-banana-pro-preview')).toBe(false);
    expect(isChatCapableModelId('genie-4')).toBe(false);
    expect(isChatCapableModelId('aqa')).toBe(false);
  });

  it('accumulates streamed chat chunks cleanly and captures model and usage metadata', async () => {
    const stream = streamFromChunks([
      'data: {"id":"req_1","model":"gemini-3.5-flash-lite","choices":[{"delta":{"content":"Hello "}}]}\n\n',
      'data: {"id":"req_1","model":"gemini-3.5-flash-lite","choices":[{"delta":{"content":"world!"}}],"usage":{"prompt_tokens":4,"completion_tokens":2,"total_tokens":6}}\n\n',
      'data: [DONE]\n\n',
    ]);

    let latestText = '';
    const result = await consumeChatSseStream(stream, {
      onDelta: (acc) => {
        latestText = acc;
      },
    });

    expect(latestText).toBe('Hello world!');
    expect(result.text).toBe('Hello world!');
    expect(result.model).toBe('gemini-3.5-flash-lite');
    expect(result.usage?.totalTokens).toBe(6);
  });

  it('throws on SSE error payloads instead of silently returning empty text', async () => {
    const stream = streamFromChunks([
      'data: {"error":{"message":"Model gemini-2.5-flash is unavailable","code":"UPSTREAM_NOT_FOUND"}}\n\n',
    ]);

    await expect(
      consumeChatSseStream(stream, {
        onDelta: () => undefined,
      }),
    ).rejects.toThrow('Model gemini-2.5-flash is unavailable');
  });
});
