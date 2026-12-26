export class PayloadTooLargeError extends Error {
  readonly status = 413;

  constructor(maxBytes: number) {
    super(`Request body exceeds ${maxBytes} bytes`);
    this.name = "PayloadTooLargeError";
  }
}

/**
 * Reads a request body as UTF-8 text while enforcing a hard byte limit.
 * Fast-fails on Content-Length and cancels the underlying stream immediately
 * if a chunked body exceeds maxBytes, preventing unbounded RAM buffering.
 */
export async function readBoundedText(request: Request, maxBytes: number): Promise<string> {
  const rawLen = request.headers.get("content-length");
  if (rawLen !== null) {
    const parsed = Number(rawLen);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  if (!request.body) {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    return text;
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(combined);
}
