import 'server-only';
import type { McpServer, ScopeChallengeHandler } from '@modelcontextprotocol/server';
import { registeredClient, BETA_CLIENTS, type RegisteredClient } from '../clients';
import { grantableScopes, SCOPES, type Scope } from '../scopes';
import { FIND_TOKEN } from './find-token';
import { GET_APPROVAL_STATUS } from './get-approval-status';
import { GET_LIMITS } from './get-limits';
import { GET_PORTFOLIO } from './get-portfolio';
import { LIST_CONTACTS } from './list-contacts';
import type { ToolContext, ToolDefinition } from './tool-kit';

/** Every tool the server has: read tools only in this beta. Propose tools join here. */
export const TOOLS: readonly ToolDefinition[] = Object.freeze([
  GET_LIMITS,
  GET_PORTFOLIO,
  LIST_CONTACTS,
  FIND_TOKEN,
  GET_APPROVAL_STATUS,
]);

/** The scopes some tool needs: what the 401 asks for and the metadata lists (`read` today). */
export function servedScopes(tools: readonly ToolDefinition[] = TOOLS): readonly Scope[] {
  return SCOPES.filter((scope) => scope === 'read' || tools.some((tool) => tool.scope === scope));
}

/** Who is calling: the token's scopes and its client, from the bearer check. */
export interface Caller {
  readonly scopes: readonly string[];
  readonly clientId: string;
}

/**
 * The step-up answer for a tool the token lacks the scope for: a 403 the
 * SDK sends before the tool runs, naming every scope the connection needs
 * (Claude re-authorizes for exactly that list).
 */
function challengeFor(tool: ToolDefinition, caller: Caller): ScopeChallengeHandler {
  return () => {
    if (caller.scopes.includes(tool.scope)) return undefined;
    const needed = SCOPES.filter((scope) => scope === tool.scope || caller.scopes.includes(scope));
    return { scopes: ['read', ...needed.filter((scope) => scope !== 'read')] };
  };
}

/**
 * Registers on one request's server every tool the caller's client could
 * ever hold the scope for (its ceiling in clients.ts). A tool within the
 * token's scopes runs; one within the client's ceiling but beyond the
 * token answers 403 insufficient_scope, so hosted Claude can step up; one
 * beyond the ceiling isn't there at all, so Claude Code (read only) never
 * sees a tool it could only loop on.
 */
export function registerTools(
  server: McpServer,
  caller: Caller,
  context: ToolContext,
  tools: readonly ToolDefinition[] = TOOLS,
  clients: readonly RegisteredClient[] = BETA_CLIENTS,
): void {
  const client = registeredClient(caller.clientId, clients);
  // Every connection reads; a token without read (which consent never grants) gets nothing.
  if (client === null || !caller.scopes.includes('read')) return;
  const ceiling = grantableScopes(SCOPES, client.maxScope);
  for (const tool of tools) {
    if (!ceiling.includes(tool.scope)) continue;
    tool.register(server, context, { scopeChallenge: challengeFor(tool, caller) });
  }
}
