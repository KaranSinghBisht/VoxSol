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
  /** Asks, cancels and the pause. Read tools use `list` and `activity` only. */
  readonly agent: AgentDeps;
}

export interface ToolAccount {
  readonly wallet: string | null;
  readonly currency: CurrencyCode;
}

export interface SavedContact {
  /** The address book's row id. A send ask names this, never the label. */
  readonly id: string;
  readonly name: string;
  readonly address: string;
}

export type ToolHoldings = Holdings & {
  readonly asOf: string;
  /** Currency units per US dollar when prices were known, otherwise null. */
  readonly perUsd: number | null;
};

/** One ask the tools may store. Times are the database clock's, as ISO text. */
export interface CreatedAsk {
  readonly id: string;
  readonly expiresAt: string;
  readonly contactEnding: string | null;
  /** Whole seconds left, from the database clock. */
  readonly secondsLeft: number;
}

/** Why an ask was not stored. The tool turns each into one fixed sentence. */
export type AskRefusal = 'paused' | 'limited' | 'unknown_contact' | 'deleting';

export type AskResult = CreatedAsk | AskRefusal;

export interface AgentStatusRow {
  readonly id: string;
  readonly kind: 'swap' | 'send';
  readonly from: 'SOL' | 'USDC' | 'USDT' | null;
  readonly to: 'SOL' | 'USDC' | 'USDT' | null;
  readonly token: 'SOL' | 'USDC' | 'USDT' | null;
  readonly amount: string;
  readonly unit: 'token' | 'inr' | 'usd';
  readonly status: 'pending' | 'declined' | 'cancelled' | 'expired';
  /** Whole seconds left while the ask is still waiting, otherwise null. */
  readonly secondsLeft: number | null;
  readonly contactEnding: string | null;
  readonly proposalStatus:
    'pending' | 'approved' | 'submitted' | 'finalized' | 'failed' | 'expired' | 'cancelled' | null;
  /** True once this browser paid the ask from the allowance and the chain called it final. */
  readonly allowancePaid: boolean;
  /** True once a device key claimed the ask, before the chain has called it final. */
  readonly allowanceClaimed: boolean;
}

export interface AgentMovement {
  readonly direction: 'in' | 'out';
  readonly mint: string;
  readonly amount: string;
}

export interface AgentActivityRow {
  readonly kind: 'send' | 'swap';
  readonly status: 'submitted' | 'finalized' | 'failed';
  readonly createdAt: Date;
  readonly recipientEnding: string | null;
  readonly movements: readonly AgentMovement[];
}

/** A swap or a send as the propose tools hand it to the database. */
export interface AgentSwapAsk {
  readonly from: 'SOL' | 'USDC' | 'USDT';
  readonly to: 'SOL' | 'USDC' | 'USDT';
  readonly amount: string;
  readonly unit: 'token' | 'inr' | 'usd';
}

export interface AgentSendAsk {
  readonly token: 'SOL' | 'USDC' | 'USDT';
  readonly amount: string;
  readonly unit: 'token' | 'inr' | 'usd';
  readonly contactId: string;
}

/**
 * What the ask tools do, keyed by the token's user. Tests pass stand-ins.
 * Nothing here lifts a pause, changes a limit, or returns a contact's name.
 */
export interface AgentDeps {
  /** The operator's pause, read when the tool runs. */
  readonly appPaused: () => boolean;
  readonly createSwap: (
    userId: string,
    grantId: string,
    clientName: string,
    ask: AgentSwapAsk,
  ) => Promise<AskResult>;
  readonly createSend: (
    userId: string,
    grantId: string,
    clientName: string,
    ask: AgentSendAsk,
  ) => Promise<AskResult>;
  readonly cancel: (
    userId: string,
    grantId: string,
    requestId: string,
  ) => Promise<'cancelled' | 'too_late' | 'not_waiting'>;
  readonly pause: (userId: string) => Promise<void>;
  readonly list: (userId: string, grantId: string) => Promise<readonly AgentStatusRow[]>;
  readonly activity: (userId: string) => Promise<readonly AgentActivityRow[]>;
}

/** Whose request this is, and what the tools may read or ask for them. */
export interface ToolContext {
  readonly userId: string;
  /** Empty when the token carried no grant: ask tools then store nothing. */
  readonly grantId: string;
  readonly clientName: string;
  /** The wallet's address on this site, where a request waits: the only one an ask tool may hand back. */
  readonly walletUrl: string;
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
