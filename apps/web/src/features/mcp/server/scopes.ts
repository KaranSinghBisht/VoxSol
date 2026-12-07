import 'server-only';
import { isLoopbackRedirect } from './redirect-uri';

/**
 * What a connected app may do. `read`: the read tools (limits, portfolio,
 * quotes, contacts by name, activity). `propose`: create proposals that the
 * user must still approve in the app, by tap inside the allowance or by
 * passkey above it. No scope lets an app sign, approve, loosen a limit, add a
 * contact or turn on automatic signing: those exist only in the app.
 */
export const SCOPES = ['read', 'propose'] as const;
export type Scope = (typeof SCOPES)[number];

/**
 * The redirect hosts whose clients may hold `propose`. A code, and so a
 * token, is only ever delivered to the redirect URI, so this list names who
 * can end up holding the token, whatever a client calls itself. Changing it
 * is a reviewed commit, never a setting.
 *
 * - claude.ai: Claude on the web, desktop and mobile, whose one OAuth
 *   callback is https://claude.ai/api/mcp/auth_callback (README, "What
 *   Claude requires"). Not claude.com: no Claude document names it.
 * - Loopback (`http://localhost` or `http://127.0.0.1` on any port): Claude
 *   Code, which listens on the user's own machine. Any program on that
 *   machine can listen there too, so the consent screen says so.
 */
export const PROPOSE_REDIRECT_HOSTS: ReadonlySet<string> = new Set(['claude.ai']);
export const PROPOSE_ON_LOOPBACK = true;

const KNOWN: ReadonlySet<string> = new Set(SCOPES);

/**
 * The scopes a request asks for, from its space-separated `scope`, always
 * with `read` (every connection can read, and nothing can be proposed
 * without it). Unknown names are dropped, not refused (RFC 6749 section
 * 3.3 lets the server ignore them), so a client that also asks for
 * something like `offline_access` still connects.
 */
export function requestedScopes(scope: string | undefined): readonly Scope[] {
  const names = new Set((scope ?? '').split(' ').filter((name) => KNOWN.has(name)));
  return SCOPES.filter((name) => name === 'read' || names.has(name));
}

/** Whether a client redirecting to `redirectUri` may ever hold `propose`. */
export function mayPropose(redirectUri: string): boolean {
  if (!URL.canParse(redirectUri)) return false;
  const url = new URL(redirectUri);
  if (isLoopbackRedirect(url)) return PROPOSE_ON_LOOPBACK;
  return url.protocol === 'https:' && PROPOSE_REDIRECT_HOSTS.has(url.hostname);
}

/** What the consent screen may offer: the request's scopes, without `propose` for other hosts. */
export function grantableScopes(
  requested: readonly Scope[],
  redirectUri: string,
): readonly Scope[] {
  const propose = mayPropose(redirectUri);
  return requested.filter((scope) => scope !== 'propose' || propose);
}

/**
 * The scopes the user approved: only those on offer, and always `read`
 * (every connection can read; there is nothing to propose without it).
 * Null when the user approved something not on offer, which our own page
 * never sends.
 */
export function approvedScopes(
  offered: readonly Scope[],
  approved: readonly Scope[],
): readonly Scope[] | null {
  if (approved.some((scope) => !offered.includes(scope))) return null;
  if (!approved.includes('read')) return null;
  return SCOPES.filter((scope) => approved.includes(scope));
}

/** The scopes as OAuth writes them: space-separated, in a fixed order. */
export function scopeString(scopes: readonly Scope[]): string {
  return SCOPES.filter((scope) => scopes.includes(scope)).join(' ');
}
