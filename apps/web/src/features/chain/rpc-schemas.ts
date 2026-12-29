// scripts/rpc-shape.ts imports this file under plain Node: only packages and
// relative imports with their extension.
import { isAddress, isBlockhash, isSignature } from '@solana/kit';
import * as z from 'zod';

/**
 * The answers the browser accepts from its RPC, one schema per method, in
 * the shapes Kit 8.6's types and Agave's RPC describe (checked 7 Dec 2026
 * against PublicNode with scripts/rpc-shape.ts). The four allowance methods
 * were checked against the Solana RPC docs on 10 Dec 2026. Integers arrive
 * as bigints (json.ts). Only what the check uses is required; anything else
 * an account carries (rentEpoch, space) is dropped, except in a simulation,
 * whose optional cross-check fields (fee, preBalances, loadedAddresses) the
 * checker reads itself.
 */

/** Every integer the browser reads is a u64 on chain: anything outside 0 to 2^64 - 1 is malformed. */
const U64_MAX = 2n ** 64n - 1n;
const u64 = z.bigint().nonnegative().max(U64_MAX);
const slot = u64;
const address = z.string().refine((value) => isAddress(value));
const blockhash = z.string().refine((value) => isBlockhash(value));
const signature = z.string().refine((value) => isSignature(value));

/** An account read with base64 data, or null where none exists. */
export const accountSchema = z
  .object({
    data: z.tuple([z.string(), z.literal('base64')]),
    executable: z.boolean(),
    lamports: u64,
    owner: address,
  })
  .nullable();

const context = z.object({ slot });

/** The JSON-RPC 2.0 envelope of an answer: a result or an error, for this request's ID. */
export const envelopeSchema = z.union([
  z.object({ jsonrpc: z.literal('2.0'), id: z.bigint(), result: z.unknown() }),
  z.object({
    jsonrpc: z.literal('2.0'),
    id: z.bigint().nullable(),
    error: z.object({ code: z.bigint(), message: z.string() }),
  }),
]);

/** The parameters of each method the browser may call. */
type Params = readonly unknown[];

/** How many addresses a getMultipleAccounts call asked for. */
function requestedCount(params: Params): number | null {
  const [addresses] = params;
  return Array.isArray(addresses) ? addresses.length : null;
}

const simulationConfig = z.object({
  minContextSlot: z.union([z.bigint(), z.number()]),
  accounts: z.object({ addresses: z.array(z.string()) }),
});

/** How many post-states a simulation asked for, and the oldest slot it may run on. */
function simulationAsked(params: Params): { count: number; minContextSlot: bigint } | null {
  const config = simulationConfig.safeParse(params[1]);
  if (!config.success) return null;
  const { minContextSlot, accounts } = config.data;
  return { count: accounts.addresses.length, minContextSlot: BigInt(minContextSlot) };
}

const multipleAccounts = z.object({ context, value: z.array(accountSchema) });

/** getAccountInfo's answer: the account (or null where none exists) at a context slot. */
const accountInfo = z.object({ context, value: accountSchema });

/** The sample window's length in seconds: a u16 on chain (60 on mainnet). */
const u16 = z.bigint().nonnegative().max(65_535n);

/**
 * One performance sample as getRecentPerformanceSamples lists it, newest
 * slot first. `slot` is the slot the sample was taken at. numSlots is a u64
 * and samplePeriodSecs a u16. Transaction counts are dropped. The slot is
 * kept: a later check refuses a run whose slots repeat, do not step
 * backward, or sit too far behind the slot just read.
 */
const performanceSample = z.object({
  slot: u64,
  numSlots: u64,
  samplePeriodSecs: u16,
});

const performanceSamples = z.array(performanceSample);

const simulation = z.object({
  context,
  value: z.looseObject({ err: z.unknown(), accounts: z.array(accountSchema).nullable() }),
});

const latestBlockhash = z.object({
  context,
  value: z.object({ blockhash, lastValidBlockHeight: u64 }),
});

/**
 * One signature's status, or null when no node in the cluster knows it
 * (with searchTransactionHistory, nor its ledger). `err` is null for a
 * transaction that ran without error, or the error, which is never kept.
 */
const signatureStatus = z
  .object({
    slot,
    err: z.unknown(),
    confirmationStatus: z.enum(['processed', 'confirmed', 'finalized']).nullable(),
  })
  .nullable();

const signatureStatuses = z.object({ context, value: z.array(signatureStatus) });

/**
 * getEpochInfo at one commitment: the slot and the block height of the same
 * bank, read together, so a height comes with the slot it was true at.
 */
const epochInfo = z.object({ absoluteSlot: slot, blockHeight: u64 });

const minContextSlotConfig = z.object({ minContextSlot: z.union([z.bigint(), z.number()]) });

/** The oldest slot a call asked to be answered at, or null when it set none. */
function minContextSlotOf(params: Params): bigint | null {
  const config = minContextSlotConfig.safeParse(params[0]);
  return config.success ? BigInt(config.data.minContextSlot) : null;
}

/** How many signatures a getSignatureStatuses call asked about. */
function signaturesAsked(params: Params): number | null {
  const [signatures] = params;
  return Array.isArray(signatures) ? signatures.length : null;
}

/** One of an address's transactions, newest first, as getSignaturesForAddress lists them. */
const addressSignature = z.object({
  signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
  slot,
  err: z.unknown(),
  blockTime: z.bigint().nullable().optional(),
});

/** How many signatures a getSignaturesForAddress call asked for at most. */
function limitAsked(params: Params): number | null {
  const config = z.object({ limit: z.union([z.bigint(), z.number()]) }).safeParse(params[1]);
  return config.success ? Number(config.data.limit) : null;
}

/** How many performance samples the call asked for. The docs cap this at 720. */
function samplesAsked(params: Params): number | null {
  const [limit] = params;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0) return null;
  return limit;
}

/** A token balance in a transaction's meta: whose account, which mint, how much in base units. */
const tokenBalance = z.looseObject({
  accountIndex: u64,
  mint: address,
  owner: address.optional(),
  uiTokenAmount: z.looseObject({ amount: z.string().regex(/^(0|[1-9][0-9]{0,19})$/) }),
});

/**
 * A finalized version 0 transaction as getTransaction gives it in base64:
 * the wire bytes (every signature with them), and from its meta whether it
 * failed (the error itself is never kept), the fee, and the balances before
 * and after, by account index over the static keys then the lookup tables'
 * writable and readonly addresses.
 */
const transactionResult = z.object({
  slot,
  transaction: z.tuple([z.string(), z.literal('base64')]),
  meta: z.looseObject({
    err: z.unknown(),
    fee: u64,
    preBalances: z.array(u64),
    postBalances: z.array(u64),
    preTokenBalances: z.array(tokenBalance).optional(),
    postTokenBalances: z.array(tokenBalance).optional(),
    loadedAddresses: z
      .object({ writable: z.array(address), readonly: z.array(address) })
      .optional(),
  }),
});

/**
 * The version every swap this app signs has, true by construction: the
 * browser refuses any other, read from the bytes it checked
 * (features/swap/prepare-swap.ts), whatever the server says. The searches
 * pass every other version as not the swap.
 */
export const ISSUED_TRANSACTION_VERSION = 0n;

/** The versions getTransaction answers with when asked for at most version 1. */
const transactionVersion = z.object({
  version: z.union([z.literal('legacy'), z.literal(0n), z.literal(1n)]),
});

/** A transaction of another version than the app issues: never one of ours, so not read further. */
export interface OtherVersion {
  readonly otherVersion: 'legacy' | 1n;
}

/**
 * getTransaction's answer, asked with maxSupportedTransactionVersion 1:
 * null when the node has none; another version than the issued one, read no
 * further; or the issued version, in full. An unknown version is malformed.
 */
function transactionRead(result: unknown) {
  if (result === null) return null;
  const { version } = transactionVersion.parse(result);
  if (version !== ISSUED_TRANSACTION_VERSION) return { otherVersion: version } as OtherVersion;
  return transactionResult.parse(result);
}

/**
 * Each method the browser calls, with the result it must return. A result
 * of the wrong shape, or with another number of accounts than asked for, is
 * malformed. No other method can be sent.
 */
export const METHODS = {
  getMultipleAccounts: {
    parse: (result: unknown, params: Params) => {
      const parsed = multipleAccounts.parse(result);
      if (parsed.value.length !== requestedCount(params)) throw new RangeError('account count');
      return parsed;
    },
  },
  simulateTransaction: {
    parse: (result: unknown, params: Params) => {
      const parsed = simulation.parse(result);
      const asked = simulationAsked(params);
      const accounts = parsed.value.accounts;
      if (asked === null) throw new RangeError('simulation parameters');
      // A node that ran it on older state than the read before it broke its promise.
      if (parsed.context.slot < asked.minContextSlot) throw new RangeError('slot');
      if (accounts !== null && accounts.length !== asked.count) {
        throw new RangeError('account count');
      }
      return parsed;
    },
  },
  getLatestBlockhash: {
    parse: (result: unknown, params: Params) => {
      const parsed = latestBlockhash.parse(result);
      const asked = minContextSlotOf(params);
      // A node behind the slot it was asked to be at broke its promise.
      if (asked !== null && parsed.context.slot < asked) throw new RangeError('slot');
      return parsed;
    },
  },
  getSignatureStatuses: {
    parse: (result: unknown, params: Params) => {
      const parsed = signatureStatuses.parse(result);
      if (parsed.value.length !== signaturesAsked(params)) throw new RangeError('status count');
      return parsed;
    },
  },
  getEpochInfo: {
    parse: (result: unknown) => epochInfo.parse(result),
  },
  getSignaturesForAddress: {
    parse: (result: unknown, params: Params) => {
      const parsed = z.array(addressSignature).parse(result);
      const limit = limitAsked(params);
      if (limit === null || parsed.length > limit) throw new RangeError('signature count');
      return parsed;
    },
  },
  getTransaction: {
    parse: (result: unknown) => transactionRead(result),
  },
  getAccountInfo: {
    parse: (result: unknown) => accountInfo.parse(result),
  },
  getRecentPerformanceSamples: {
    parse: (result: unknown, params: Params) => {
      const parsed = performanceSamples.parse(result);
      const limit = samplesAsked(params);
      // A node that returns more samples than it was asked for broke its promise.
      if (limit === null || parsed.length > limit) throw new RangeError('sample count');
      return parsed;
    },
  },
  getMinimumBalanceForRentExemption: {
    parse: (result: unknown) => u64.parse(result),
  },
  sendTransaction: {
    parse: (result: unknown) => signature.parse(result),
  },
} as const;

export type RpcMethod = keyof typeof METHODS;
export type RpcResult<M extends RpcMethod> = ReturnType<(typeof METHODS)[M]['parse']>;
