import 'server-only';
import type { RegisteredClient } from './clients';
import type { McpConfig } from './config';
import {
  checkAuthorization,
  consentFragment,
  type AuthorizationParams,
  type AuthorizePageError,
} from './authorization-request';

export interface AuthorizeDeps {
  readonly config: McpConfig;
  /** Who may connect; BETA_CLIENTS unless a test says otherwise. */
  readonly clients?: readonly RegisteredClient[];
}

export type { AuthorizePageError } from './authorization-request';

const NO_STORE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

function redirect(location: string): Response {
  return new Response(null, { status: 303, headers: { ...NO_STORE, Location: location } });
}

/** The query, each name at most once (RFC 6749 section 3.1); null for a repeated one. */
function readQuery(url: URL): AuthorizationParams | null {
  const query: Record<string, string> = {};
  for (const [name, value] of url.searchParams) {
    if (Object.hasOwn(query, name)) return null;
    query[name] = value;
  }
  return query;
}

/**
 * Our own consent page with an error and no request: for every failure
 * before the client and its redirect URI are known to belong together, so
 * an unknown client can never use us to redirect anyone anywhere (RFC 6749
 * 4.1.2.1; the Client ID Metadata Document draft, section 6.1).
 */
export function pageError(config: McpConfig, error: AuthorizePageError): Response {
  return redirect(`${config.endpoints.consent}?error=${error}`);
}

/** An error sent back to the client's own, checked redirect URI, with `state` and `iss` (RFC 9207). */
export function clientError(
  config: McpConfig,
  redirectUri: string,
  error: string,
  state: string | null,
): Response {
  const url = new URL(redirectUri);
  url.searchParams.set('error', error);
  if (state !== null) url.searchParams.set('state', state);
  url.searchParams.set('iss', config.issuer);
  return redirect(url.href);
}

/**
 * GET /oauth/authorize. Each parameter at most once, then the checks in
 * authorization-request.ts: a failure before the client and its redirect
 * are known to belong together goes to our own page, a later one back to
 * the client. A request that passes is not stored: nobody is signed in yet,
 * so writing here would let anyone fill the table. The browser goes to the
 * consent page with the checked parameters in the fragment, which no server
 * or log ever sees; the page signs the user in with Privy and sends them
 * back, to be checked again and stored as that user's (consent-routes.ts).
 */
export function authorize(request: Request, deps: AuthorizeDeps): Promise<Response> {
  const { config } = deps;
  const query = readQuery(new URL(request.url));
  if (query === null) return Promise.resolve(pageError(config, 'invalid_request'));
  const check = checkAuthorization(query, config, deps.clients);
  if (check.ok) {
    return Promise.resolve(
      redirect(`${config.endpoints.consent}#${consentFragment(check.checked)}`),
    );
  }
  if (check.page !== null) return Promise.resolve(pageError(config, check.page));
  return Promise.resolve(clientError(config, check.redirectUri, check.error, check.state));
}
