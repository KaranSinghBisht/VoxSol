import 'server-only';

/** Longer than any real callback; past this a URI is refused unread. */
export const MAX_REDIRECT_URI_LENGTH = 512;

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An http URL on the user's own machine (RFC 8252 section 7.3), where native apps listen. */
export function isLoopbackRedirect(url: URL): boolean {
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Whether a client may register this redirect URI: https, or http on a
 * loopback host (the MCP authorization spec's rule), with no user name or
 * password and no fragment (RFC 6749 section 3.1.2), and written exactly as
 * the URL parser would write it, so two spellings of one address can't be
 * told apart later.
 */
export function isAcceptableRedirectUri(value: string): boolean {
  if (value.length > MAX_REDIRECT_URI_LENGTH || !URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.username !== '' || url.password !== '' || url.hash !== '') return false;
  if (url.href !== value) return false;
  return url.protocol === 'https:' || isLoopbackRedirect(url);
}

/** A loopback URI with the port taken out, for comparing two that may differ only there. */
function withoutPort(url: URL): string {
  const copy = new URL(url.href);
  copy.port = '';
  return copy.href;
}

/**
 * Whether `requested` is one of the client's registered redirect URIs.
 * Exact string comparison (OAuth 2.1, and the MCP security guide: "exact
 * string matching (not pattern matching or wildcards)"), with the one
 * exception RFC 8252 section 7.3 and the Client ID Metadata Document draft
 * (section 4.2) make: a loopback URI matches whatever port the app chose
 * when everything else is the same.
 */
export function matchesRegisteredRedirect(
  requested: string,
  registered: readonly string[],
): boolean {
  if (!isAcceptableRedirectUri(requested)) return false;
  if (registered.includes(requested)) return true;
  const url = new URL(requested);
  // Only a loopback request may differ in its port; a registered entry equal to it
  // without the port then has the same http scheme and loopback host.
  if (!isLoopbackRedirect(url)) return false;
  const bare = withoutPort(url);
  return registered.some((entry) => URL.canParse(entry) && withoutPort(new URL(entry)) === bare);
}

/** The host a consent screen names for a redirect URI: `claude.ai`, or `localhost` for any loopback. */
export function redirectHost(redirectUri: string): string {
  const url = new URL(redirectUri);
  return isLoopbackRedirect(url) ? 'localhost' : url.hostname;
}
