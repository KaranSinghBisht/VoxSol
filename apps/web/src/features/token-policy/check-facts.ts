import { TOKEN_SYMBOLS, TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { LogValue } from '@/observability/server-log';
import { TOKEN_POLICY, type MintFacts, type TokenPolicyEntry } from './facts';
import { parseMintAccount } from './mint-account';

/** A fact that differs between the record and the chain. */
export type FactField = keyof MintFacts;

const FACT_FIELDS: readonly FactField[] = [
  'program',
  'decimals',
  'mintAuthority',
  'freezeAuthority',
  'extensions',
  'permanentDelegate',
  'transferHookProgram',
  'transferFeeBasisPoints',
];

/**
 * Reads a mint account: the `value` of getAccountInfo with
 * `encoding: "jsonParsed"`. Injected, so a refresh job can pass its RPC
 * client and tests a stand-in. It may throw; that counts as unreadable.
 */
export type MintReader = (mint: string) => Promise<unknown>;

export interface FactCheckReport {
  /** Tokens whose mint matched its record in every field. */
  readonly unchanged: readonly TokenSymbol[];
  /** Tokens whose mint differs from its record, with the fields that differ. */
  readonly changed: readonly {
    readonly symbol: TokenSymbol;
    readonly fields: readonly FactField[];
  }[];
  /** Tokens whose mint couldn't be read or wasn't a mint. */
  readonly unreadable: readonly TokenSymbol[];
  /** True when a person must look: anything changed or couldn't be read. */
  readonly alert: boolean;
}

/** The fields in which `observed` differs from `recorded`, in a fixed order. */
export function compareMintFacts(recorded: MintFacts, observed: MintFacts): FactField[] {
  return FACT_FIELDS.filter((field) => !sameValue(recorded[field], observed[field]));
}

function sameValue(a: MintFacts[FactField], b: MintFacts[FactField]): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => item === b[index]);
  }
  return a === b;
}

/**
 * Reads every beta token's mint and compares it with the recorded facts
 * (facts.ts), so a new freeze authority, a changed mint authority or a new
 * extension raises an alert instead of going unnoticed: the warnings a user
 * hears come from the record. Mints are read one at a time, to stay inside a
 * free RPC plan's rate limit.
 */
export async function checkTokenFacts(
  read: MintReader,
  policy: Readonly<Record<TokenSymbol, TokenPolicyEntry>> = TOKEN_POLICY,
): Promise<FactCheckReport> {
  const unchanged: TokenSymbol[] = [];
  const changed: { symbol: TokenSymbol; fields: FactField[] }[] = [];
  const unreadable: TokenSymbol[] = [];
  for (const symbol of TOKEN_SYMBOLS) {
    const observed = await readFacts(read, TOKENS[symbol].mint);
    if (observed === null) {
      unreadable.push(symbol);
      continue;
    }
    const fields = compareMintFacts(policy[symbol].facts, observed);
    if (fields.length === 0) unchanged.push(symbol);
    else changed.push({ symbol, fields });
  }
  return { unchanged, changed, unreadable, alert: changed.length + unreadable.length > 0 };
}

async function readFacts(read: MintReader, mint: string): Promise<MintFacts | null> {
  try {
    return parseMintAccount(await read(mint));
  } catch {
    // The reader's error may quote an RPC URL with its key: "unreadable" is all that is kept.
    return null;
  }
}

/** Fields for the check's log line: token symbols and field names only. */
export function factCheckLogFields(report: FactCheckReport): Record<string, LogValue> {
  return {
    alert: report.alert,
    changed: report.changed.map(({ symbol, fields }) => `${symbol}:${fields.join('+')}`).join(','),
    unreadable: report.unreadable.join(','),
  };
}
