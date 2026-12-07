import 'server-only';
import type { Scope } from './scopes';

/**
 * The clients that may connect in the beta, known "by other means, such
 * as by pre-registering" (Client ID Metadata Document draft 03): their
 * metadata documents are never fetched. Each entry was copied from the
 * document claude.ai served on 7 Dec 2026, and is compared as whole
 * strings. Changing this list is a reviewed commit.
 *
 * `maxScope` is the most a client can ever be granted. Claude Code gets
 * `read` only in the beta: its callback is on the user's own machine, where
 * any program can listen with Claude Code's public client ID, so the server
 * cannot tell Claude Code from another local program. Hosted Claude's
 * callback is claude.ai's own. Revisit after the outside review.
 */
export interface RegisteredClient {
  readonly clientId: string;
  /** What the consent screen and Connected apps call it. Ours, not the client's claim. */
  readonly name: string;
  /**
   * Exact redirect URIs. A loopback entry (`http://localhost/...`) matches
   * that URI on any port and nothing else (RFC 8252 section 7.3).
   */
  readonly redirectUris: readonly string[];
  readonly maxScope: Scope;
}

export const BETA_CLIENTS: readonly RegisteredClient[] = Object.freeze([
  {
    clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    name: 'Claude',
    redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
    maxScope: 'propose',
  },
  {
    clientId: 'https://claude.ai/oauth/claude-code-client-metadata',
    name: 'Claude Code',
    redirectUris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
    maxScope: 'read',
  },
]);

/** The registered client with exactly this client ID, or null. */
export function registeredClient(
  clientId: string,
  clients: readonly RegisteredClient[],
): RegisteredClient | null {
  return clients.find((client) => client.clientId === clientId) ?? null;
}
