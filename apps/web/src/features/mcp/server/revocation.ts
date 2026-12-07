import 'server-only';
import { FORM_DEADLINE_MS, oauthError, readOAuthForm } from './oauth-form';
import { hasSecretShape, secretHash } from './secrets';
import type { OAuthStore } from './store';

export interface RevocationDeps {
  readonly store: OAuthStore;
  readonly deadline?: () => AbortSignal;
}

/**
 * POST /oauth/revoke (RFC 7009), for a client disconnecting itself. Either
 * of its tokens revokes the whole grant, the same as Revoke in "Connected
 * apps". The answer is 200 whether or not the token was known (section
 * 2.2), so it says nothing about which tokens exist.
 */
export async function revocationEndpoint(
  request: Request,
  deps: RevocationDeps,
): Promise<Response> {
  const deadline = (deps.deadline ?? (() => AbortSignal.timeout(FORM_DEADLINE_MS)))();
  const form = await readOAuthForm(request, deadline);
  if (form?.token === undefined || form.client_id === undefined) {
    return oauthError('invalid_request');
  }
  const { token, client_id: clientId } = form;
  if (hasSecretShape(token, 'access') || hasSecretShape(token, 'refresh')) {
    await deps.store.revokeByToken(secretHash(token), clientId);
  }
  return new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
