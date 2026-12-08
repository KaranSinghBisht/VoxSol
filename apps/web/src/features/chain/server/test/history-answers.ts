import { getBase58Decoder } from '@solana/kit';

/**
 * getTransaction results at encoding `json`, written as the raw text a node
 * sends, in the shapes the public mainnet RPC (Agave 4.5.0-rc.1) gave on
 * 8 Dec 2026 for versions legacy, 0 and 1: every field, in its order.
 * Addresses, signatures and amounts are made up by each test; nothing here
 * is from mainnet but the structure.
 *
 * What differs by version, as observed (645 v1 transactions in 10 blocks,
 * and SIMD-0385 and Agave's UiRawMessage agree):
 * - legacy: the message has no `addressTableLookups` and no
 *   `transactionConfig`; `meta.loadedAddresses` is empty;
 * - 0: the message has `addressTableLookups`; the accounts they load are in
 *   `meta.loadedAddresses`, and balances list them after the keys;
 * - 1: no lookup tables at all (no `addressTableLookups`, loaded addresses
 *   always empty); a `transactionConfig` replaces compute budget
 *   instructions, and `fee` is 5,000 lamports a signature plus its
 *   `priorityFee`, paid by the first key.
 * Each answer also carries `transactionIndex` and `version`.
 */

export const SYSTEM_PROGRAM = '11111111111111111111111111111111';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
/** A token account's rent, as every SPL token account observed held. */
export const TOKEN_ACCOUNT_RENT = 2_039_280n;

const base58 = getBase58Decoder();

/** One balance of a token account, as `preTokenBalances` and `postTokenBalances` list it. */
export interface RawTokenBalanceParts {
  readonly index: number;
  readonly mint: string;
  readonly owner: string;
  readonly amount: bigint;
  readonly decimals: number;
}

export interface RawInstruction {
  readonly program: number;
  readonly accounts: readonly number[];
  readonly data: string;
}

export interface AnswerParts {
  /** The raw `version` value ('"legacy"', '0', '1', ...), or null to leave the field out. */
  readonly version: string | null;
  /** One for each required signature, in the keys' order. */
  readonly signatures: readonly string[];
  readonly keys: readonly string[];
  /** numRequiredSignatures, numReadonlySignedAccounts, numReadonlyUnsignedAccounts. */
  readonly header: readonly [number, number, number];
  readonly instructions: readonly RawInstruction[];
  /** Raw `innerInstructions`. */
  readonly inner?: string;
  /** Before and after, in lamports, for each key and then each loaded address. */
  readonly lamports: readonly (readonly [bigint, bigint])[];
  readonly preTokens?: readonly RawTokenBalanceParts[];
  readonly postTokens?: readonly RawTokenBalanceParts[];
  readonly fee: bigint;
  /** Raw `err`. */
  readonly err?: string;
  readonly loaded?: { readonly writable: readonly string[]; readonly readonly: readonly string[] };
  /** Raw `addressTableLookups`: by default `[]` at version 0, left out otherwise; null leaves it out. */
  readonly lookups?: string | null;
  /** Raw `transactionConfig`: by default one at version 1, left out otherwise; null leaves it out. */
  readonly config?: string | null;
  readonly slot?: number;
  readonly blockTime?: number;
}

/** A v1 `transactionConfig` as nodes write it; a field the sender didn't set is null. */
export function v1Config(priorityFee: bigint | null = null, computeUnitLimit = 150): string {
  const fee = priorityFee === null ? 'null' : priorityFee.toString();
  return `{"computeUnitLimit":${String(computeUnitLimit)},"heapSize":null,"loadedAccountsDataSizeLimit":32768,"priorityFee":${fee}}`;
}

function u64le(value: bigint): number[] {
  return Array.from({ length: 8 }, (_, i) => Number((value >> BigInt(8 * i)) & 0xffn));
}

/** The System program's transfer: instruction 2 (a u32), then the lamports. */
export function systemTransferData(lamports: bigint): string {
  return base58.decode(new Uint8Array([2, 0, 0, 0, ...u64le(lamports)]));
}

/** The Token program's transferChecked: instruction 12, the amount, the decimals. */
export function transferCheckedData(amount: bigint, decimals: number): string {
  return base58.decode(new Uint8Array([12, ...u64le(amount), decimals]));
}

/** The Token program's transfer: instruction 3, the amount. */
export function tokenTransferData(amount: bigint): string {
  return base58.decode(new Uint8Array([3, ...u64le(amount)]));
}

/** A token balance for decimals of 1 or more, the only kind these fixtures write. */
function tokenBalance(balance: RawTokenBalanceParts): string {
  const whole = 10n ** BigInt(balance.decimals);
  const ui = `${(balance.amount / whole).toString()}.${(balance.amount % whole).toString().padStart(balance.decimals, '0')}`;
  const uiString = ui.replace(/\.?0+$/, '') || '0';
  // A float: "5.0", as the node writes it (null for nothing).
  const uiAmount =
    balance.amount === 0n ? 'null' : uiString.includes('.') ? uiString : `${uiString}.0`;
  return `{"accountIndex":${String(balance.index)},"mint":"${balance.mint}","owner":"${balance.owner}","programId":"${TOKEN_PROGRAM}","uiTokenAmount":{"amount":"${balance.amount.toString()}","decimals":${String(balance.decimals)},"uiAmount":${uiAmount},"uiAmountString":"${uiString}"}}`;
}

function quoted(values: readonly string[]): string {
  return `[${values.map((value) => `"${value}"`).join(',')}]`;
}

function instruction(ix: RawInstruction): string {
  return `{"accounts":[${ix.accounts.join(',')}],"data":"${ix.data}","programIdIndex":${String(ix.program)},"stackHeight":1}`;
}

function logs(parts: AnswerParts): string {
  const lines = parts.instructions.flatMap((ix) => {
    const program = parts.keys[ix.program] ?? SYSTEM_PROGRAM;
    return [`Program ${program} invoke [1]`, `Program ${program} success`];
  });
  return quoted(lines);
}

function metaText(parts: AnswerParts): string {
  const err = parts.err ?? 'null';
  const status = err === 'null' ? '{"Ok":null}' : `{"Err":${err}}`;
  const loaded = parts.loaded ?? { writable: [], readonly: [] };
  const balances = (pick: 0 | 1) =>
    `[${parts.lamports.map((pair) => pair[pick].toString()).join(',')}]`;
  const tokens = (list?: readonly RawTokenBalanceParts[]) =>
    `[${(list ?? []).map(tokenBalance).join(',')}]`;
  return [
    '"computeUnitsConsumed":150',
    '"costUnits":1481',
    `"err":${err}`,
    `"fee":${parts.fee.toString()}`,
    `"innerInstructions":${parts.inner ?? '[]'}`,
    `"loadedAddresses":{"readonly":${quoted(loaded.readonly)},"writable":${quoted(loaded.writable)}}`,
    `"logMessages":${logs(parts)}`,
    `"postBalances":${balances(1)}`,
    `"postTokenBalances":${tokens(parts.postTokens)}`,
    `"preBalances":${balances(0)}`,
    `"preTokenBalances":${tokens(parts.preTokens)}`,
    '"rewards":[]',
    `"status":${status}`,
  ].join(',');
}

function messageText(parts: AnswerParts): string {
  const [required, readonlySigned, readonlyUnsigned] = parts.header;
  const lookups =
    parts.lookups === undefined ? (parts.version === '0' ? '[]' : null) : parts.lookups;
  const config =
    parts.config === undefined ? (parts.version === '1' ? v1Config() : null) : parts.config;
  return [
    `"accountKeys":${quoted(parts.keys)}`,
    ...(lookups === null ? [] : [`"addressTableLookups":${lookups}`]),
    `"header":{"numReadonlySignedAccounts":${String(readonlySigned)},"numReadonlyUnsignedAccounts":${String(readonlyUnsigned)},"numRequiredSignatures":${String(required)}}`,
    `"instructions":[${parts.instructions.map(instruction).join(',')}]`,
    '"recentBlockhash":"CkMfSTHKFGkhc7s3CDfydN44ZrqsB4U3XWbf1p7Q1oBv"',
    ...(config === null ? [] : [`"transactionConfig":${config}`]),
  ].join(',');
}

/**
 * Whether a node refuses to return `result` to a request allowing versions
 * up to `max`: a numbered version above it, or any numbered version when
 * the request names no limit (Agave's validate_version), with -32015.
 */
function refused(result: string, max: unknown): boolean {
  const version = (JSON.parse(result) as { version?: unknown } | null)?.version;
  if (typeof version !== 'number') return false;
  return typeof max !== 'number' || version > max;
}

/**
 * A fetch stand-in for getTransaction that answers each signature with its
 * result (raw JSON text), or null for one it doesn't have, in any order.
 * A version above the request's limit gets the node's -32015 refusal,
 * unless `honoursLimit` is false: a node that returns it anyway.
 */
export function answeringFetch(
  results: ReadonlyMap<string, string>,
  honoursLimit = true,
): typeof fetch {
  const answer = (_input: string, init: { readonly body: string }): Promise<Response> => {
    const body = JSON.parse(init.body) as {
      id: number;
      params: [string, { maxSupportedTransactionVersion?: unknown }];
    };
    const result = results.get(body.params[0]) ?? 'null';
    const id = String(body.id);
    const limit = body.params[1].maxSupportedTransactionVersion;
    const text =
      honoursLimit && refused(result, limit)
        ? `{"jsonrpc":"2.0","error":{"code":-32015,"message":"Transaction version is not supported by the requesting client."},"id":${id}}`
        : `{"jsonrpc":"2.0","result":${result},"id":${id}}`;
    return Promise.resolve(new Response(text, { status: 200 }));
  };
  return answer as unknown as typeof fetch;
}

/** The `result` of getTransaction for these parts, as raw JSON text. */
export function transactionAnswer(parts: AnswerParts): string {
  return [
    `{"blockTime":${String(parts.blockTime ?? 1_796_743_352)}`,
    `"meta":{${metaText(parts)}}`,
    `"slot":${String(parts.slot ?? 479_040_737)}`,
    `"transaction":{"message":{${messageText(parts)}},"signatures":${quoted(parts.signatures)}}`,
    `"transactionIndex":82`,
    ...(parts.version === null ? [] : [`"version":${parts.version}`]),
  ]
    .join(',')
    .concat('}');
}
