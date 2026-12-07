import 'server-only';
import type { z } from 'zod';
import { readBody } from '@/observability/server/read-body';

/**
 * The largest body a user route reads unless it says otherwise: 4 KiB. An
 * address book change is under 1 KiB even with a 128-character name written
 * as JSON escapes.
 */
export const MAX_BODY_BYTES = 4096;

/**
 * Whether the request says its body is JSON: `application/json`, any case,
 * with or without parameters such as a charset. A form or a "simple"
 * cross-site request can't send this type without the browser asking first.
 */
export function isJsonContentType(request: Request): boolean {
  const value = request.headers.get('content-type');
  if (value === null) return false;
  const [mediaType = ''] = value.split(';');
  return mediaType.trim().toLowerCase() === 'application/json';
}

export type BodyRead<T> =
  { readonly ok: true; readonly value: T; readonly bytes: Uint8Array } | { readonly ok: false };

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/** The bytes as JSON, or undefined when they aren't UTF-8 or aren't JSON. */
function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(strictUtf8.decode(bytes)) as unknown;
  } catch {
    // Not UTF-8, or not JSON: the caller answers invalid_request.
    return undefined;
  }
}

/**
 * The body, read as a stream and abandoned past `maxBytes` or once `stop`
 * aborts (the browser left, or the deadline passed). A stream that fails
 * midway (a dropped connection) reads as nothing: the caller refuses.
 */
async function bodyBytes(
  request: Request,
  maxBytes: number,
  stop: AbortSignal,
): Promise<Uint8Array | null> {
  try {
    const bytes = await readBody(request, maxBytes, stop);
    return bytes instanceof Uint8Array ? bytes : null;
  } catch {
    // The stream itself failed: nobody is waiting for an answer that explains it.
    return null;
  }
}

/**
 * The body, decoded as UTF-8, parsed as JSON and checked with `schema`,
 * with its raw bytes (for an idempotency key's request hash). Any failure
 * is the same answer (invalid_request): the reason never matters to our own
 * page, which always sends a valid body.
 */
export async function readJsonInput<T>(
  request: Request,
  schema: z.ZodType<T>,
  options: { readonly maxBytes: number; readonly stop: AbortSignal },
): Promise<BodyRead<T>> {
  const bytes = await bodyBytes(request, options.maxBytes, options.stop);
  if (bytes === null) return { ok: false };
  const json = parseJson(bytes);
  if (json === undefined) return { ok: false };
  const parsed = schema.safeParse(json);
  return parsed.success ? { ok: true, value: parsed.data, bytes } : { ok: false };
}

/** For a write that takes no body: true only if none came. */
export async function hasNoBody(request: Request, stop: AbortSignal): Promise<boolean> {
  const bytes = await bodyBytes(request, 0, stop);
  return bytes !== null && bytes.byteLength === 0;
}

/**
 * The query string as one value per name, checked with `schema`. A name
 * given twice is refused rather than guessed at.
 */
export function readQuery<T>(
  url: string,
  schema: z.ZodType<T>,
): { ok: true; value: T } | { ok: false } {
  const params = new URL(url).searchParams;
  const values: Record<string, string> = {};
  for (const [name, value] of params) {
    if (Object.hasOwn(values, name)) return { ok: false };
    values[name] = value;
  }
  const parsed = schema.safeParse(values);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
}
