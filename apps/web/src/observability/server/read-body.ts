import 'server-only';
import { answer } from './forward';

/** Long enough for a phone on a slow network to send a few kilobytes. */
const READ_DEADLINE_MS = 10_000;

/** The default deadline: 10 seconds from now. */
export function readDeadline(): AbortSignal {
  return AbortSignal.timeout(READ_DEADLINE_MS);
}

export type BodyResult = Uint8Array | 'too_large' | 'timed_out';

/** The chunks as one array. */
function concat(chunks: readonly Uint8Array[], size: number): Uint8Array {
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** Settles when `signal` aborts, at once if it already has. */
function expiry(signal: AbortSignal): Promise<'timed_out'> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve('timed_out');
    else {
      signal.addEventListener(
        'abort',
        () => {
          resolve('timed_out');
        },
        { once: true },
      );
    }
  });
}

/**
 * The request's body; 'too_large' when it is larger than `maxBytes`, and
 * 'timed_out' when it hasn't all arrived by `deadline`. A declared length
 * over the limit is refused before anything is read; any other body is read
 * only until it passes the limit or the deadline, then the rest is cancelled.
 */
export async function readBody(
  request: Request,
  maxBytes: number,
  deadline: AbortSignal,
): Promise<BodyResult> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > maxBytes) return 'too_large';
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const expired = expiry(deadline);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const next = await Promise.race([reader.read(), expired]);
    if (next === 'timed_out' || (!next.done && size + next.value.byteLength > maxBytes)) {
      await reader.cancel();
      return next === 'timed_out' ? next : 'too_large';
    }
    if (next.done) return concat(chunks, size);
    size += next.value.byteLength;
    chunks.push(next.value);
  }
}

/** The answer for a body that couldn't be read whole. */
export function unreadable(result: 'too_large' | 'timed_out'): Response {
  return result === 'too_large' ? answer(413, 'too_large') : answer(408, 'timed_out');
}
