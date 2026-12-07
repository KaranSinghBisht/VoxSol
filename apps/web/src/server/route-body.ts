import 'server-only';
import type { z } from 'zod';
import { readBody } from '@/observability/server/read-body';

/**
 * The largest body a user route reads: 4 KiB. The largest request today, an
 * address book change, is under 1 KiB even with a 128-character name written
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

export type BodyRead<T> = { readonly ok: true; readonly value: T } | { readonly ok: false };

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
 * The request's body, read as a stream and abandoned past MAX_BODY_BYTES or
 * at `deadline`, then decoded as UTF-8, parsed as JSON and checked with
 * `schema`. Any failure is the same answer (invalid_request): the reason
 * never matters to our own page, which always sends a valid body.
 */
export async function readJsonInput<T>(
  request: Request,
  schema: z.ZodType<T>,
  deadline: AbortSignal,
): Promise<BodyRead<T>> {
  const bytes = await readBody(request, MAX_BODY_BYTES, deadline);
  if (!(bytes instanceof Uint8Array)) return { ok: false };
  const json = parseJson(bytes);
  if (json === undefined) return { ok: false };
  const parsed = schema.safeParse(json);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
}
