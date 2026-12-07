import 'server-only';

/**
 * What a connected app may do. `read`: the read tools (limits, portfolio,
 * quotes, contacts by name, activity). `propose`: create proposals that the
 * user must still approve in the app, by tap inside the allowance or by
 * passkey above it. No scope lets an app sign, approve, loosen a limit, add a
 * contact or turn on automatic signing: those exist only in the app.
 */
export const SCOPES = ['read', 'propose'] as const;
export type Scope = (typeof SCOPES)[number];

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

/**
 * What the consent screen may offer: the request's scopes up to the
 * client's ceiling (clients.ts). A client asking for more is offered less,
 * and the token response's `scope` says what it got (RFC 6749 5.1).
 */
export function grantableScopes(requested: readonly Scope[], maxScope: Scope): readonly Scope[] {
  return requested.filter((scope) => scope !== 'propose' || maxScope === 'propose');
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
