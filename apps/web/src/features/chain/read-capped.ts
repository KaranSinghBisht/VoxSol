// scripts/rpc-shape.ts imports this file under plain Node: keep it free of imports.

/**
 * A response body as UTF-8 text, or null once it passes `maxBytes`: a
 * declared length over the limit is refused before anything is read, and
 * any other body is read only until it passes the limit, then cancelled.
 * It rejects when the body stream fails, such as when the request's signal
 * aborts it.
 */
export async function readCapped(response: Response, maxBytes: number): Promise<string | null> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let size = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(decoder.decode(next.value, { stream: true }));
  }
  parts.push(decoder.decode());
  return parts.join('');
}
