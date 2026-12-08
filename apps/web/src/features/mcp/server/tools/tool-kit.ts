import 'server-only';
import type {
  CallToolResult,
  McpServer,
  ScopeChallengeHandler,
} from '@modelcontextprotocol/server';
import { shortAddress } from '@voxsol/spoken-preview';
import type { CurrencyCode } from '@/features/portfolio/currencies';
import type { Holdings } from '@/features/portfolio/holdings';
import { describeError } from '@/observability/error-detail';
import type { ServerLog } from '@/observability/server-log';
import type { Scope } from '../scopes';

/**
 * What the read tools take from the rest of the app: the token's user's own
 * data, read on the server, never anything a client sends. Tests pass
 * stand-ins; tools/live-deps.ts reads the database and the portfolio's
 * sources.
 */
export interface ToolDeps {
  /** The user's verified wallet and chosen currency; null for no such user. */
  readonly account: (userId: string) => Promise<ToolAccount | null>;
  /** The user's saved contacts as the server stores them (the latest signed book). */
  readonly contacts: (userId: string) => Promise<readonly SavedContact[]>;
  /** A wallet's holdings in a currency, exactly as the portfolio screen gets them. */
  readonly holdings: (wallet: string, currency: CurrencyCode) => Promise<ToolHoldings>;
  /** A tool's failure, by class name only. */
  readonly log: ServerLog;
}

export interface ToolAccount {
  readonly wallet: string | null;
  readonly currency: CurrencyCode;
}

export interface SavedContact {
  readonly name: string;
  readonly address: string;
}

export type ToolHoldings = Holdings & { readonly asOf: string };

/** Whose request this is, and what the tools may read for them. */
export interface ToolContext {
  readonly userId: string;
  readonly deps: ToolDeps;
}

/** What every tool's registration takes besides its own config: the SDK's scope challenge. */
export interface ToolOptions {
  readonly scopeChallenge: ScopeChallengeHandler;
}

/**
 * One tool: its name, the scope a token needs to call it, and how it
 * registers on one request's server (tools/registry.ts decides whether).
 */
export interface ToolDefinition {
  readonly name: string;
  readonly scope: Scope;
  readonly register: (server: McpServer, context: ToolContext, options: ToolOptions) => void;
}

/** Read-only, and the same answer for the same state: hints Claude may show, never a control. */
export const READ_ONLY = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** A structured result, with its text block repeating it, as the specification asks. */
export function structured(value: Readonly<Record<string, unknown>>): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: { ...value },
  };
}

/** A fixed sentence for a call that could not be answered: never an error's own message. */
export function notAnswered(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/** An address as every tool shows one: its first and last four characters, never in full. */
export function masked(address: string): string {
  return shortAddress(address);
}

/**
 * Runs a tool's read, turning any failure into the tool's fixed sentence
 * and a log line with the error's class name and fixed code only, so no
 * message, address or upstream text reaches the model or the log.
 */
export async function answered(
  context: ToolContext,
  event: string,
  failure: string,
  read: () => Promise<CallToolResult>,
): Promise<CallToolResult> {
  try {
    return await read();
  } catch (error) {
    context.deps.log(event, { detail: describeError(error) });
    return notAnswered(failure);
  }
}
