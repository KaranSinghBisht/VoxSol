import 'server-only';
import * as z from 'zod';
import { answerOk, refuse } from '@/server/route-answers';
import { writeRoute, type UserRoute } from '@/server/user-route';
import { checkAuthorization, pendingRequestOf } from './authorization-request';
import { CONSENT_ERRORS, screenOf, type ConsentDeps, type ConsentError } from './consent-routes';
import { newSecret, secretHash } from './secrets';

/**
 * What the consent page read from its URL fragment and sends back: the
 * parameters /oauth/authorize checked, which anyone can write into a link.
 * Lengths are bounded here; everything else is checked again below.
 */
export const ConsentOpen = z.strictObject({
  client_id: z.string().max(256),
  redirect_uri: z.string().max(512),
  code_challenge: z.string().max(64),
  scope: z.string().max(256).optional(),
  state: z.string().max(512).optional(),
});

/**
 * POST /api/mcp/consent/open: the first call a signed-in user's consent
 * page makes. Every check /oauth/authorize made is made again (the client
 * ID exactly one of the compiled list, the exact redirect, S256, `state`,
 * the scopes), since the fragment is attacker-reachable input; a failure
 * is `request_invalid` and goes nowhere. A request that passes is stored
 * now, for the first time, as this user's, under the hash of a random
 * handle that only this answer carries, and with at most 5 waiting per
 * user (`too_many_waiting`). The answer is the handle and the screen: the
 * compiled client's name and hosts derived from it, nothing the request
 * said.
 */
export function consentOpenRoute(deps: ConsentDeps): UserRoute {
  return writeRoute<z.infer<typeof ConsentOpen>, undefined, ConsentError>({
    name: 'mcp.consent_open',
    routePath: '/api/mcp/consent/open/route',
    errors: CONSENT_ERRORS,
    onboarding: 'required',
    input: ConsentOpen,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) => {
      if (call.user.deletionRequestedAt !== null) return refuse('deletion_requested');
      const params = { ...call.input, response_type: 'code', code_challenge_method: 'S256' };
      const check = checkAuthorization(params, deps.config, deps.clients);
      if (!check.ok) return refuse('request_invalid');
      const request = pendingRequestOf(check.checked, deps.config);
      const handle = newSecret('request');
      const saved = await deps
        .storeFor(call.db)
        .savePendingRequest(
          secretHash(handle),
          request,
          call.user.id,
          deps.config.lifetimes.requestSeconds,
        );
      if (saved === 'too_many') return refuse('too_many_waiting');
      return answerOk({ request: handle, ...screenOf(request, check.checked.client) });
    },
  });
}
