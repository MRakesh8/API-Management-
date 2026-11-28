/**
 * Utility to parse Server-Sent Events (SSE) from a ReadableStream or async iterable chunk stream.
 * Yields parsed JSON objects or strings from 'data: ...' lines.
 */
export async function* parseSseStream(
  stream: ReadableStream<Uint8Array> | NodeJS.ReadableStream | AsyncIterable<Uint8Array>,
): AsyncIterable<string> {
  const decoder = new TextDecoder();
  let buffer = '';

  for await (const chunk of stream as AsyncIterable<Uint8Array | string>) {
    const text = typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    buffer += text;

    const lines = buffer.split('\n');
    // Keep the last partial line in buffer
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith(':')) {
        // SSE comment or keepalive ping
        continue;
      }
      if (line.startsWith('data:')) {
        const data = line.slice(5).trim();
        yield data;
      }
    }
  }

  // Process any remaining data in buffer
  if (buffer.trim()) {
    const line = buffer.trim();
    if (line.startsWith('data:')) {
      yield line.slice(5).trim();
    }
  }
}
