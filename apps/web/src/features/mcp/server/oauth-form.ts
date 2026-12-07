import 'server-only';
import { readCapped } from './capped-read';

/** The largest token or revocation request read: every field together is under 1 KiB. */
export const MAX_FORM_BYTES = 4096;
/** How long the body may take to arrive. Claude allows itself 10 seconds per OAuth call. */
export const FORM_DEADLINE_MS = 5000;

/** The OAuth error codes the token and revocation endpoints answer with (RFC 6749 5.2, RFC 8707). */
export type OAuthErrorCode =
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_grant'
  | 'unsupported_grant_type'
  | 'invalid_target';

const NO_STORE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };

/** A JSON answer from an OAuth endpoint, never cached (RFC 6749 5.1). */
export function oauthJson(body: Readonly<Record<string, unknown>>, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

/** `{ "error": code }`: 401 for invalid_client, 400 for the rest. No description is ever sent. */
export function oauthError(error: OAuthErrorCode): Response {
  return oauthJson({ error }, error === 'invalid_client' ? 401 : 400);
}

function isFormType(request: Request): boolean {
  const [type = ''] = (request.headers.get('content-type') ?? '').split(';');
  return type.trim().toLowerCase() === 'application/x-www-form-urlencoded';
}

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * A POST's form body as one value per name: the form type, at most
 * MAX_FORM_BYTES within the deadline, strict UTF-8, no name twice (RFC 6749
 * section 3.2), and no client secret in any form, since every client here
 * is public. Null for anything else, answered `invalid_request`.
 */
export async function readOAuthForm(
  request: Request,
  deadline: AbortSignal,
): Promise<Readonly<Record<string, string>> | null> {
  if (request.method !== 'POST' || !isFormType(request)) return null;
  if (request.headers.has('authorization')) return null;
  const bytes = await readCapped(request, MAX_FORM_BYTES, deadline);
  if (!(bytes instanceof Uint8Array)) return null;
  let text: string;
  try {
    text = strictUtf8.decode(bytes);
  } catch {
    // Not UTF-8: refused like any other malformed body.
    return null;
  }
  const form: Record<string, string> = {};
  for (const [name, value] of new URLSearchParams(text)) {
    if (Object.hasOwn(form, name)) return null;
    form[name] = value;
  }
  return Object.hasOwn(form, 'client_secret') ? null : form;
}
