import 'server-only';

export type CappedRead = Uint8Array | 'too_large' | 'timed_out' | 'failed';

/** Settles with 'timed_out' when `stop` aborts, at once if it already has. */
function stopped(stop: AbortSignal): Promise<'timed_out'> {
  return new Promise((resolve) => {
    if (stop.aborted) resolve('timed_out');
    else {
      stop.addEventListener(
        'abort',
        () => {
          resolve('timed_out');
        },
        { once: true },
      );
    }
  });
}

function joined(chunks: readonly Uint8Array[], size: number): Uint8Array {
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return all;
}

/**
 * A response or request body, read until it passes `maxBytes` or `stop`
 * aborts, then cancelled. A declared length over the cap is refused before
 * anything is read. A stream that fails midway is 'failed', never thrown.
 */
export async function readCapped(
  message: { readonly headers: Headers; readonly body: ReadableStream<Uint8Array> | null },
  maxBytes: number,
  stop: AbortSignal,
): Promise<CappedRead> {
  const declared = Number(message.headers.get('content-length') ?? '0');
  if (!Number.isFinite(declared) || declared > maxBytes) return 'too_large';
  if (message.body === null) return new Uint8Array(0);
  const reader = message.body.getReader();
  const expired = stopped(stop);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), expired]);
      if (next === 'timed_out' || (!next.done && size + next.value.byteLength > maxBytes)) {
        await reader.cancel().catch(() => undefined);
        return next === 'timed_out' ? next : 'too_large';
      }
      if (next.done) return joined(chunks, size);
      size += next.value.byteLength;
      chunks.push(next.value);
    }
  } catch {
    // The stream broke: the caller refuses, and nobody needs the reason.
    return 'failed';
  }
}
