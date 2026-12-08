import 'server-only';
import { isAddress, isSignature } from '@solana/kit';
import { z } from 'zod';
import { postRpc, ServerRpcError, type ServerRpcOptions } from './server-rpc';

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
 * - getTransaction: one transaction with its balances before and after.
 * Helius's getTransactionsForAddress, which covers token accounts in one
 * call, is for paid plans only (https://www.helius.dev/blog/introducing-gettransactionsforaddress).
 * Both read at `finalized`: what Activity shows never rolls back.
 */

/** The most getSignaturesForAddress returns in one call. */
export const SIGNATURES_PER_CALL_MAX = 1000;
/** A transaction naming more accounts than this isn't read: a v0 transaction holds at most 256. */
const MAX_ACCOUNT_KEYS = 256;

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
  const answer = await postRpc(options, method, [account, config]);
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
  /** The network fee, in lamports, paid by the first account. */
  readonly fee: bigint;
  /** Every account, in the order balances refer to: static keys, then loaded writable, then loaded read-only. */
  readonly accounts: readonly string[];
  /** The first this many accounts signed it. */
  readonly signerCount: number;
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

/** getTransaction's result at encoding `json`: only the fields read here. */
const RawTransaction = z.object({
  slot: u64,
  meta: z.object({
    err: z.unknown(),
    fee: u64,
    preBalances: balances,
    postBalances: balances,
    preTokenBalances: tokenBalances,
    postTokenBalances: tokenBalances,
    loadedAddresses: z.object({ writable: loaded, readonly: loaded }).optional(),
  }),
  transaction: z.object({
    message: z.object({
      accountKeys: z.array(address).min(1).max(MAX_ACCOUNT_KEYS),
      header: z.object({ numRequiredSignatures: u64 }),
    }),
  }),
});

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
    signerCount >= 1 &&
    signerCount <= transaction.message.accountKeys.length &&
    [...preTokenBalances, ...postTokenBalances].every(
      (each) => each.accountIndex < accounts.length,
    );
  if (!fits) return null;
  return {
    slot: raw.slot,
    failed: meta.err !== null && meta.err !== undefined,
    fee: meta.fee,
    accounts,
    signerCount,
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
 *   version it won't return at version 0) or its answer isn't one this
 *   reader understands. Not a fault of the connection: the list skips it
 *   and counts it.
 */
export type TransactionRead =
  | { readonly kind: 'found'; readonly transaction: HistoryTransaction }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable' };

/**
 * getTransaction at `finalized`, encoding `json`, legacy and version 0.
 * Throws a ServerRpcError only when no usable JSON-RPC answer came back
 * (unreachable, an HTTP error, a broken envelope).
 */
export async function transactionForHistory(
  options: ServerRpcOptions,
  transactionSignature: string,
): Promise<TransactionRead> {
  const config = { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 0 };
  const answer = await postRpc(options, 'getTransaction', [transactionSignature, config]);
  if (answer.kind === 'error') return { kind: 'unreadable' };
  if (answer.result === null) return { kind: 'absent' };
  const raw = RawTransaction.safeParse(answer.result);
  const transaction = raw.success ? historyTransactionOf(raw.data) : null;
  return transaction === null ? { kind: 'unreadable' } : { kind: 'found', transaction };
}
