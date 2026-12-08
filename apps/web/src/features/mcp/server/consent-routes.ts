import 'server-only';
import type { Db } from '@voxsol/db';
import { z } from 'zod';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import { answerOk, refuse } from '@/server/route-answers';
import { writeRoute, type UserRoute } from '@/server/user-route';
import { BETA_CLIENTS, registeredClient, type RegisteredClient } from './clients';
import type { McpConfig } from './config';
import { isLoopbackRedirect, redirectHost } from './redirect-uri';
import { approvedScopes, SCOPES, type Scope } from './scopes';
import { hasSecretShape, newSecret, secretHash } from './secrets';
import type { OAuthStore, PendingRequest } from './store';

/**
 * The consent page's two calls. Both are user routes (server/README.md):
 * the Privy access token in the Authorization header is the sign-in, so the
 * "bridge" is the route kit itself. Both are POSTs carrying the request's
 * handle in the body, so it never appears in a URL the server logs. No cookie session exists to forge: a
 * cross-site page can't attach the header, and the kit also refuses a write
 * from any Origin but our own. The page itself must refuse to be framed,
 * which the site's CSP (`frame-ancestors 'none'`) and X-Frame-Options
 * already do for every page.
 */
export const CONSENT_ERRORS = {
  ...KIT_ERRORS,
  /** No such request, it expired (10 minutes), was decided, or another user opened it first. */
  request_unknown: 404,
  /** The decision approves a scope the screen didn't offer, or leaves out `read`. */
  scope_not_offered: 422,
} as const;
type ConsentError = keyof typeof CONSENT_ERRORS;

export interface ConsentDeps {
  readonly config: McpConfig;
  /** The store over the route's own database pool (call.db): oauthStore in production. */
  readonly storeFor: (db: Db) => OAuthStore;
  /** Who may connect; BETA_CLIENTS unless a test says otherwise. */
  readonly clients?: readonly RegisteredClient[];
}

const RequestHandle = z.string().refine((value) => hasSecretShape(value, 'request'));

export const ConsentRequest = z.strictObject({ request: RequestHandle });
export const ConsentDecision = z.strictObject({
  request: RequestHandle,
  approve: z.boolean(),
  scopes: z.array(z.enum(SCOPES)).max(SCOPES.length),
});

/**
 * What the screen shows: the client's name as the compiled list has it
 * today (looked up again by its exact ID, never read from the request) and
 * the host of its client ID, as the metadata draft (section 10.6) and
 * Claude's own guidance say, and where the code will be sent. No logo,
 * and nothing the client wrote, not even its `state`. A loopback redirect
 * is flagged: any program on the user's computer could be listening there.
 */
function screenOf(request: PendingRequest, client: RegisteredClient) {
  return {
    client: { host: new URL(client.clientId).hostname, name: client.name },
    redirectHost: redirectHost(request.redirectUri),
    loopback: isLoopbackRedirect(new URL(request.redirectUri)),
    offered: request.offered,
    downgraded: request.downgraded,
  };
}

/**
 * POST /api/mcp/consent/details with `{ request }`: the request, claimed by
 * the first user who opens it (a write, since claiming is one). A request
 * whose client has left the compiled list since is unknown.
 */
export function consentDetailsRoute(deps: ConsentDeps): UserRoute {
  return writeRoute<z.infer<typeof ConsentRequest>, undefined, ConsentError>({
    name: 'mcp.consent_details',
    routePath: '/api/mcp/consent/details/route',
    errors: CONSENT_ERRORS,
    onboarding: 'required',
    input: ConsentRequest,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) => {
      const pending = await deps
        .storeFor(call.db)
        .claimPendingRequest(secretHash(call.input.request), call.user.id);
      const client =
        pending === null ? null : registeredClient(pending.clientId, deps.clients ?? BETA_CLIENTS);
      if (pending === null || client === null) return refuse('request_unknown');
      return answerOk(screenOf(pending, client));
    },
  });
}

/** Where the browser goes next: the client's redirect URI with a code or an error, and `iss`. */
function clientRedirect(
  config: McpConfig,
  request: PendingRequest,
  result: { readonly code: string } | { readonly error: 'access_denied' },
): string {
  const url = new URL(request.redirectUri);
  if ('code' in result) url.searchParams.set('code', result.code);
  else url.searchParams.set('error', result.error);
  if (request.state !== null) url.searchParams.set('state', request.state);
  url.searchParams.set('iss', config.issuer);
  return url.href;
}

/** Approves: one grant for the user, and one code bound to the request's PKCE and redirect. */
async function approve(
  store: OAuthStore,
  config: McpConfig,
  userId: string,
  request: PendingRequest,
  scopes: readonly Scope[],
): Promise<string> {
  const code = newSecret('code');
  await store.createGrant(
    {
      userId,
      clientId: request.clientId,
      clientName: request.clientName,
      redirectUri: request.redirectUri,
      scopes,
      resource: request.resource,
      lifetimeSeconds: config.lifetimes.grantSeconds,
    },
    {
      hash: secretHash(code),
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
      lifetimeSeconds: config.lifetimes.codeSeconds,
    },
  );
  return clientRedirect(config, request, { code });
}

/**
 * POST /api/mcp/consent: the user's decision. The scopes are checked
 * against what was offered before the request is used up, so a bad body
 * leaves it decidable; then the request is taken (once only) and either
 * denied or turned into a grant and a code. The answer is the URL to send
 * the browser to, built here from the stored redirect URI only.
 */
export function consentDecisionRoute(deps: ConsentDeps): UserRoute {
  return writeRoute<z.infer<typeof ConsentDecision>, undefined, ConsentError>({
    name: 'mcp.consent_decision',
    routePath: '/api/mcp/consent/route',
    errors: CONSENT_ERRORS,
    onboarding: 'required',
    input: ConsentDecision,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) => {
      const hash = secretHash(call.input.request);
      const store = deps.storeFor(call.db);
      const seen = await store.claimPendingRequest(hash, call.user.id);
      if (seen === null) return refuse('request_unknown');
      const scopes = call.input.approve ? approvedScopes(seen.offered, call.input.scopes) : [];
      if (scopes === null) return refuse('scope_not_offered');
      const pending = await store.takePendingRequest(hash, call.user.id);
      if (pending === null) return refuse('request_unknown');
      const redirect = call.input.approve
        ? await approve(store, deps.config, call.user.id, pending, scopes)
        : clientRedirect(deps.config, pending, { error: 'access_denied' });
      return answerOk({ redirect });
    },
  });
}
