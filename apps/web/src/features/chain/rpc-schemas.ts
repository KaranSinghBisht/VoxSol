// scripts/rpc-shape.ts imports this file under plain Node: only packages and
// relative imports with their extension.
import { isAddress, isBlockhash } from '@solana/kit';
import { z } from 'zod';

/**
 * The answers the browser accepts from its RPC, one schema per method, in
 * the shapes Kit 8.6's types and Agave's RPC describe (checked 7 Dec 2026
 * against PublicNode with scripts/rpc-shape.ts). Integers arrive as bigints
 * (json.ts). Only what the check uses is required; anything else an account
 * carries (rentEpoch, space) is dropped, except in a simulation, whose
 * optional cross-check fields (fee, preBalances, loadedAddresses) the
 * checker reads itself.
 */

/** Every integer the browser reads is a u64 on chain: anything outside 0 to 2^64 - 1 is malformed. */
const U64_MAX = 2n ** 64n - 1n;
const u64 = z.bigint().nonnegative().max(U64_MAX);
const slot = u64;
const address = z.string().refine((value) => isAddress(value));
const blockhash = z.string().refine((value) => isBlockhash(value));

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
} as const;

export type RpcMethod = keyof typeof METHODS;
export type RpcResult<M extends RpcMethod> = ReturnType<(typeof METHODS)[M]['parse']>;
