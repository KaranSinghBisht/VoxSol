import 'server-only';
import type { McpServer, ScopeChallengeHandler } from '@modelcontextprotocol/server';
import { registeredClient, BETA_CLIENTS, type RegisteredClient } from '../clients';
import { grantableScopes, SCOPES, type Scope } from '../scopes';
import { CANCEL_REQUEST } from './cancel-request';
import { FIND_TOKEN } from './find-token';
import { GET_ACTIVITY } from './get-activity';
import { GET_APPROVAL_STATUS } from './get-approval-status';
import { GET_LIMITS } from './get-limits';
import { GET_PORTFOLIO } from './get-portfolio';
import { GET_QUOTE } from './get-quote';
import { LIST_CONTACTS } from './list-contacts';
import { PAUSE_AI } from './pause-ai';
import { PROPOSE_SEND } from './propose-send';
import { PROPOSE_SWAP } from './propose-swap';
import type { ToolContext, ToolDefinition } from './tool-kit';

/** Every tool the server has. Propose tools are registered only for a client whose ceiling allows them. */
export const TOOLS: readonly ToolDefinition[] = Object.freeze([
  GET_LIMITS,
  GET_PORTFOLIO,
  LIST_CONTACTS,
  FIND_TOKEN,
  GET_APPROVAL_STATUS,
  GET_QUOTE,
  GET_ACTIVITY,
  PROPOSE_SWAP,
  PROPOSE_SEND,
  CANCEL_REQUEST,
  PAUSE_AI,
]);

/** The scopes some tool needs: what the 401 asks for and the metadata lists (`read` and `propose`). */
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
