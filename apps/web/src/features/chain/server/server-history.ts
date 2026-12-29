import 'server-only';
import { isAddress, isSignature } from '@solana/kit';
import * as z from 'zod';
import { readRpc, ServerRpcError, type ServerRpcOptions } from './server-rpc';

/**
 * Reading an address's past transactions from the server's RPC (Helius,
 * server-rpc.ts: the key in a header), for the Activity list. Two standard
 * methods, both on Helius's free plan at 1 credit a call (checked 8 Dec 2026,
 * https://www.helius.dev/docs/billing/credits):
 * - getSignaturesForAddress: the signatures naming an address, newest
 *   first, at most 1,000 a call, paged with `before`. It does not include
 *   transactions that name only the address's token accounts
 *   (https://www.helius.dev/docs/api-reference/rpc/http/getsignaturesforaddress),
 *   so each token account is asked about on its own.
 * - getTransaction: one transaction with its balances before and after,
 *   versions legacy, 0 and 1.
 * Helius's getTransactionsForAddress, which covers token accounts in one
 * call, is for paid plans only (https://www.helius.dev/blog/introducing-gettransactionsforaddress).
 * Both read at `finalized`: what Activity shows never rolls back.
 */

/** The most getSignaturesForAddress returns in one call. */
export const SIGNATURES_PER_CALL_MAX = 1000;
/**
 * A transaction naming more accounts than this isn't read: a v0 transaction
 * holds at most 256. A v1 transaction holds at most 64 accounts and 12
 * signatures today (SIMD-0385's table; drafts would raise the accounts to
 * 96 or 128), so this bound covers it with room to spare.
 */
const MAX_ACCOUNT_KEYS = 256;
/**
 * The highest transaction version read. Version 1 (SIMD-0385) is live on
 * mainnet since slot 447,120,000 (the feature account
 * txv1aq4pp281K9um3tnPgkfX8UqtFT6wcVW3hNezGLL, read 8 Dec 2026), and more
 * than half the transactions in the blocks read that day were v1. A read at
 * a lower limit fails with -32015 for a v1 transaction; a version above
 * this one fails the same way, and is counted unreadable.
 */
const MAX_TRANSACTION_VERSION = 1;

const U64_MAX = 2n ** 64n - 1n;
const u64 = z.bigint().nonnegative().max(U64_MAX);
const address = z.string().refine((value) => isAddress(value));
const signature = z.string().refine((value) => isSignature(value));

/** One entry of getSignaturesForAddress, as the Activity list reads it. */
export interface SignatureInfo {
  readonly signature: string;
  readonly slot: bigint;
  /** The transaction failed: it moved nothing but its fee. */
  readonly failed: boolean;
  /** Unix seconds, or null where the node has no time for the block. */
  readonly blockTime: bigint | null;
}

const SignatureEntry = z
  .object({ signature, slot: u64, err: z.unknown(), blockTime: z.bigint().nullable().optional() })
  .transform((entry): SignatureInfo => ({
    signature: entry.signature,
    slot: entry.slot,
    failed: entry.err !== null && entry.err !== undefined,
    blockTime: entry.blockTime ?? null,
  }));

export interface SignaturePage {
  /** Only signatures older than this one, in the node's order. */
  readonly before: string | null;
  readonly limit: number;
}

/**
 * Up to `page.limit` signatures naming `account`, newest first, finalized.
 * Throws a ServerRpcError for no usable answer, a refusal, or more entries
 * than asked for.
 */
export async function signaturesForAddress(
  options: ServerRpcOptions,
  account: string,
  page: SignaturePage,
): Promise<SignatureInfo[]> {
  const method = 'getSignaturesForAddress';
  if (page.limit < 1 || page.limit > SIGNATURES_PER_CALL_MAX) throw new RangeError('limit');
  const config = {
    commitment: 'finalized',
    limit: page.limit,
    ...(page.before === null ? {} : { before: page.before }),
  };
  const answer = await readRpc(options, method, [account, config]);
  if (answer.kind === 'error') throw new ServerRpcError('refused', method);
  const list = z.array(SignatureEntry).max(page.limit).safeParse(answer.result);
  if (!list.success) throw new ServerRpcError('malformed', method);
  return list.data;
}

/** One token account's balance in a transaction, in base units. */
export interface TokenBalance {
  readonly accountIndex: number;
  readonly mint: string;
  /** The token account's owner, when the node says. */
  readonly owner: string | null;
  readonly amount: bigint;
}

/** What the Activity list reads of a finalized transaction. */
export interface HistoryTransaction {
  readonly slot: bigint;
  readonly failed: boolean;
  /**
   * The network fee, in lamports, paid by the first account. In v1 too: 5,000
   * a signature plus the priority fee its `transactionConfig` names.
   */
  readonly fee: bigint;
  /**
   * Every account, in the order balances refer to: static keys, then loaded
   * writable, then loaded read-only (loaded only in v0; v1 has none).
   */
  readonly accounts: readonly string[];
  /** The first this many accounts signed it. */
  readonly signerCount: number;
  /** Their signatures, in the same order: the first is the transaction's ID. */
  readonly signatures: readonly string[];
  readonly preBalances: readonly bigint[];
  readonly postBalances: readonly bigint[];
  readonly preTokenBalances: readonly TokenBalance[];
  readonly postTokenBalances: readonly TokenBalance[];
}

const RawTokenBalance = z
  .object({
    accountIndex: z.bigint().nonnegative().max(BigInt(MAX_ACCOUNT_KEYS)),
    mint: address,
    owner: address.optional(),
    uiTokenAmount: z.object({ amount: z.string().regex(/^(0|[1-9][0-9]{0,19})$/) }),
  })
  .transform((raw): TokenBalance => ({
    accountIndex: Number(raw.accountIndex),
    mint: raw.mint,
    owner: raw.owner ?? null,
    amount: BigInt(raw.uiTokenAmount.amount),
  }));

const balances = z.array(u64).max(MAX_ACCOUNT_KEYS);
const tokenBalances = z.array(RawTokenBalance).max(MAX_ACCOUNT_KEYS).nullable().optional();
const loaded = z.array(address).max(MAX_ACCOUNT_KEYS);
const signatures = z.array(signature).min(1).max(MAX_ACCOUNT_KEYS);
const noneLoaded = z.array(address).max(0);

/** What every version's `meta` carries that is read here. */
const Meta = z.object({
  err: z.unknown(),
  fee: u64,
  preBalances: balances,
  postBalances: balances,
  preTokenBalances: tokenBalances,
  postTokenBalances: tokenBalances,
});
/** The keys written in the message; the first `numRequiredSignatures` of them signed it. */
const Message = z.object({
  accountKeys: z.array(address).min(1).max(MAX_ACCOUNT_KEYS),
  header: z.object({ numRequiredSignatures: u64 }),
});

/**
 * getTransaction's result at encoding `json`, by `version` (only the fields
 * read here). Legacy and version 0 as before: version 0's lookup tables
 * load more accounts, listed in `meta.loadedAddresses` after the keys.
 */
const RawLegacyOrV0 = z.object({
  slot: u64,
  version: z.union([z.literal('legacy'), z.literal(0n)]),
  meta: Meta.extend({
    loadedAddresses: z.object({ writable: loaded, readonly: loaded }).optional(),
  }),
  transaction: z.object({ message: Message, signatures }),
});

/**
 * Version 1 has no lookup tables (SIMD-0385; Agave's JSON writes none and
 * always writes `transactionConfig`, observed on mainnet 8 Dec 2026), so
 * its message keys are every account. An answer that gives it lookups or
 * loaded addresses is not a v1 transaction this reader understands.
 */
const RawV1 = z.object({
  slot: u64,
  version: z.literal(1n),
  meta: Meta.extend({
    loadedAddresses: z.object({ writable: noneLoaded, readonly: noneLoaded }).optional(),
  }),
  transaction: z.object({
    message: Message.extend({
      addressTableLookups: z.never().optional(),
      transactionConfig: z.object({}),
    }),
    signatures,
  }),
});

/** Any other version, or none, is not read: the parse fails and the read is unreadable. */
const RawTransaction = z.union([RawLegacyOrV0, RawV1]);

/**
 * Whether a list names each token account at most once. A node lists each
 * once (all 7,574 lists observed on 8 Dec 2026 did); a repeat would count
 * one balance twice, so only a provider that lies could send it.
 */
function eachAccountOnce(list: readonly TokenBalance[]): boolean {
  return new Set(list.map((each) => each.accountIndex)).size === list.length;
}

/** The parsed answer, or null when its parts don't fit together. */
function historyTransactionOf(raw: z.output<typeof RawTransaction>): HistoryTransaction | null {
  const { meta, transaction } = raw;
  const accounts = [
    ...transaction.message.accountKeys,
    ...(meta.loadedAddresses?.writable ?? []),
    ...(meta.loadedAddresses?.readonly ?? []),
  ];
  const preTokenBalances = meta.preTokenBalances ?? [];
  const postTokenBalances = meta.postTokenBalances ?? [];
  const signerCount = Number(transaction.message.header.numRequiredSignatures);
  const fits =
    accounts.length <= MAX_ACCOUNT_KEYS &&
    meta.preBalances.length === accounts.length &&
    meta.postBalances.length === accounts.length &&
    signerCount === transaction.signatures.length &&
    signerCount <= transaction.message.accountKeys.length &&
    [...preTokenBalances, ...postTokenBalances].every(
      (each) => each.accountIndex < accounts.length,
    ) &&
    eachAccountOnce(preTokenBalances) &&
    eachAccountOnce(postTokenBalances);
  if (!fits) return null;
  return {
    slot: raw.slot,
    failed: meta.err !== null && meta.err !== undefined,
    fee: meta.fee,
    accounts,
    signerCount,
    signatures: transaction.signatures,
    preBalances: meta.preBalances,
    postBalances: meta.postBalances,
    preTokenBalances,
    postTokenBalances,
  };
}

/**
 * - found: the transaction, finalized;
 * - absent: the node has no such finalized transaction;
 * - unreadable: the node refused this one read (such as a transaction
 *   version above MAX_TRANSACTION_VERSION) or its answer isn't one this
 *   reader understands (an unknown version, or parts that don't fit). Not
 *   a fault of the connection: the list skips it and counts it.
 */
export type TransactionRead =
  | { readonly kind: 'found'; readonly transaction: HistoryTransaction }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable' };

/**
 * getTransaction at `finalized`, encoding `json`, versions legacy, 0 and 1.
 * Throws a ServerRpcError only when no usable JSON-RPC answer came back
 * (unreachable, an HTTP error, a broken envelope).
 */
export async function transactionForHistory(
  options: ServerRpcOptions,
  transactionSignature: string,
): Promise<TransactionRead> {
  const config = {
    commitment: 'finalized',
    encoding: 'json',
    maxSupportedTransactionVersion: MAX_TRANSACTION_VERSION,
  };
  const answer = await readRpc(options, 'getTransaction', [transactionSignature, config]);
  if (answer.kind === 'error') return { kind: 'unreadable' };
  if (answer.result === null) return { kind: 'absent' };
  const raw = RawTransaction.safeParse(answer.result);
  const transaction = raw.success ? historyTransactionOf(raw.data) : null;
  return transaction === null ? { kind: 'unreadable' } : { kind: 'found', transaction };
}
