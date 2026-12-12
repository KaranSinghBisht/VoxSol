import { getBase58Encoder, getBase64Encoder } from '@solana/kit';

/**
 * SOL's dollar price from Pyth's on-chain price feed, read over this
 * browser's own RPC connection, so a swap's rate can be bounded without
 * VoxSol's server (features/swap/rate-bound.ts). Pinned on 8 Dec 2026:
 *
 * - The account: Pyth's sponsored SOL/USD push feed on Solana mainnet,
 *   shard 0, listed at https://docs.pyth.network/pro/sponsored-feeds#solana
 *   and derived as findProgramAddress([shard 0 as u16 LE, feed id],
 *   pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT) (pyth-crosschain,
 *   target_chains/solana/programs/pyth-push-oracle/src/lib.rs).
 * - Its owner: the Pyth Solana Receiver, which creates and writes the
 *   account (https://docs.pyth.network/pro/contract-addresses#solana).
 * - Its layout: PriceUpdateV2 (pyth_solana_receiver_sdk/src/price_update.rs
 *   and pythnet_sdk/src/messages.rs): an 8-byte Anchor discriminator, the
 *   write authority (the account's own address for a push feed), the
 *   verification level (tag 1 = Full, nothing after it; tag 0 = Partial,
 *   refused), then feed id, price i64, conf u64, exponent i32, publish
 *   time, previous publish time, EMA price and conf, and the slot it was
 *   posted in, little-endian, 134 bytes in all.
 * - Read once from PublicNode (endpoints.ts) on 8 Dec 2026: owner,
 *   discriminator, Full, the feed id and the write authority as above;
 *   exponent -8; conf about 0.02% of the price; posted 137 slots before
 *   the read. A later read found it posted 240 slots before, with its price
 *   published 52 seconds before.
 * - Its updates: Pyth's sponsored Solana feeds default to a 60-second
 *   heartbeat or a 0.5% move (two feeds 30 seconds, one 4 minutes; the
 *   docs' table naming them didn't render, so SOL/USD's own row is
 *   unconfirmed), and "may occasionally experience delays in updates
 *   caused by chain halts, gas estimations and other issues"
 *   (https://docs.pyth.network/price-feeds/core/push-feeds/solana).
 *
 * Every rule fails closed: any other owner, length, discriminator, level,
 * feed, authority or exponent; a price posted more than MAX_PRICE_AGE_SLOTS
 * ago by the chain's own slots, or published more than MAX_PRICE_AGE_S
 * before the chain's own clock (the Clock sysvar, read in the same call);
 * a confidence wider than MAX_CONFIDENCE_BPS of
 * the price (Pyth's best practices: pause when conf/price passes a
 * threshold; it names none); or a price outside SOL's compiled band.
 */
export const PYTH_SOL_USD_ACCOUNT = '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE';
export const PYTH_RECEIVER_PROGRAM = 'rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ';
export const SOL_USD_FEED_ID = 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d';

/** sha256("account:PriceUpdateV2")[0..8], as Anchor writes it and as read on chain. */
const DISCRIMINATOR = '22f123639d7ef4cd';
const ACCOUNT_LENGTH = 134;
/** Prices are mantissas of 10^-8 dollars: the feed's exponent, pinned. */
export const PRICE_EXPONENT = -8;

/**
 * The oldest update used, in slots between the slot it was posted in and
 * the slot the read answered at: a backstop on the chain's own slots (one
 * was seen 240 slots old), never this device's clock. The publish time
 * (MAX_PRICE_AGE_S) is what bounds freshness.
 */
export const MAX_PRICE_AGE_SLOTS = 400n;

/** The widest confidence used, in basis points of the price. It sat near 2 bps when read. */
export const MAX_CONFIDENCE_BPS = 100n;

/**
 * Allowance sizing refuses when Pyth's price plus its confidence and the
 * portfolio's own dollar price differ by more than this many basis points
 * of the smaller one. A swap does not use this. It keeps the compiled band.
 */
export const SOL_PRICE_DISAGREEMENT_BPS = 1_500n;

/** True when two positive mantissas differ by at most SOL_PRICE_DISAGREEMENT_BPS of the smaller. */
export function solPricesAgree(left: bigint, right: bigint): boolean {
  if (left <= 0n || right <= 0n) return false;
  const high = left > right ? left : right;
  const low = left < right ? left : right;
  return high * 10_000n <= low * (10_000n + SOL_PRICE_DISAGREEMENT_BPS);
}

/** SOL's compiled sanity band in dollars (as limits/beta-cap.ts PRICE_BANDS.SOL), in mantissas. */
const MIN_PRICE = 1n * 10n ** 8n;
const MAX_PRICE = 100_000n * 10n ** 8n;

/** Why the oracle can't bound a swap: each fails the swap closed with its own words. */
export const ORACLE_REFUSALS = [
  'oracle_unavailable',
  'oracle_invalid',
  'oracle_stale',
  'oracle_uncertain',
] as const;
export type OracleRefusal = (typeof ORACLE_REFUSALS)[number];

/** SOL's dollar price as the feed states it, and its confidence: mantissas of 10^-8 dollars. */
export interface SolUsdPrice {
  readonly price: bigint;
  readonly conf: bigint;
}

/** An account as the browser's RPC read it: its owner and base64 data. */
export interface OracleAccount {
  readonly owner: string;
  readonly data: string;
}

/**
 * The feed account and the Clock sysvar, read in one getMultipleAccounts
 * call from a node at least as far along as the check's simulation, and
 * the slot that call answered at.
 */
export interface OracleRead {
  readonly feed: OracleAccount | null;
  readonly clock: OracleAccount | null;
  readonly contextSlot: bigint;
}

/** How old an update is: by the chain's slots since it was posted, and by its clock since it was published. */
export interface OracleAges {
  readonly slots: bigint;
  readonly seconds: bigint;
}

export type OracleReading =
  | { readonly ok: true; readonly price: SolUsdPrice }
  | { readonly ok: false; readonly reason: OracleRefusal; readonly ages?: OracleAges };

/** The Clock sysvar: the chain's own Unix time, read with the feed so the two agree. */
export const CLOCK_SYSVAR = 'SysvarC1ock11111111111111111111111111111111';
const SYSVAR_OWNER = 'Sysvar1111111111111111111111111111111111111';

/**
 * The oldest publish time used, against the chain's own clock: the feed's
 * 60-second heartbeat and 30 seconds for posting, so an ordinary update
 * (52 seconds old when seen) passes and a delayed one refuses the swap
 * until the next arrives. The posted slot alone isn't
 * enough: anyone may post an update carrying a newer timestamp than the
 * stored one, so a stalled sponsor could let someone post a real but old
 * price in a fresh slot.
 */
export const MAX_PRICE_AGE_S = 90n;
/** A publish time this far ahead of the chain's clock can't be right. */
export const MAX_AHEAD_S = 30n;

const refuse = (reason: OracleRefusal): OracleReading => ({ ok: false, reason });

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function bytesOf(base64: string): Uint8Array | null {
  try {
    return Uint8Array.from(getBase64Encoder().encode(base64));
  } catch {
    return null;
  }
}

/** The fixed parts of the account: owner, size, discriminator, Full, the feed and its authority. */
function wellFormed(account: OracleAccount, bytes: Uint8Array): boolean {
  if (account.owner !== PYTH_RECEIVER_PROGRAM || bytes.length !== ACCOUNT_LENGTH) return false;
  if (hex(bytes.subarray(0, 8)) !== DISCRIMINATOR) return false;
  const authority = getBase58Encoder().encode(PYTH_SOL_USD_ACCOUNT);
  if (hex(bytes.subarray(8, 40)) !== hex(Uint8Array.from(authority))) return false;
  if (bytes[40] !== 1) return false;
  return hex(bytes.subarray(41, 73)) === SOL_USD_FEED_ID;
}

/** The chain's Unix time from the Clock sysvar (unix_timestamp, i64 at byte 32), or null. */
function clockTime(clock: OracleAccount | null): bigint | null {
  if (clock?.owner !== SYSVAR_OWNER) return null;
  const bytes = bytesOf(clock.data);
  if (bytes?.length !== 40) return null;
  return new DataView(bytes.buffer, bytes.byteOffset, 40).getBigInt64(32, true);
}

/** Too old by the chain's slots or its clock, or dated ahead of either. */
function stale(ages: OracleAges): boolean {
  if (ages.slots < 0n || ages.slots > MAX_PRICE_AGE_SLOTS) return true;
  return ages.seconds > MAX_PRICE_AGE_S || ages.seconds < -MAX_AHEAD_S;
}

/**
 * SOL's price and confidence from the feed account, or why they can't be
 * used. With a Full level the price message starts at byte 41: feed id
 * [41, 73), price at 73, conf at 81, exponent at 89, publish time at 93,
 * posted slot at 125.
 */
export function readSolUsd(read: OracleRead | null): OracleReading {
  if (read?.feed === null || read === null) return refuse('oracle_unavailable');
  const now = clockTime(read.clock);
  const bytes = bytesOf(read.feed.data);
  if (now === null || bytes === null || !wellFormed(read.feed, bytes)) {
    return refuse('oracle_invalid');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const price = view.getBigInt64(73, true);
  const conf = view.getBigUint64(81, true);
  if (view.getInt32(89, true) !== PRICE_EXPONENT) return refuse('oracle_invalid');
  const ages = {
    slots: read.contextSlot - view.getBigUint64(125, true),
    seconds: now - view.getBigInt64(93, true),
  };
  if (stale(ages)) return { ok: false, reason: 'oracle_stale', ages };
  if (price < MIN_PRICE || price > MAX_PRICE) return refuse('oracle_invalid');
  if (conf * 10_000n > price * MAX_CONFIDENCE_BPS) return refuse('oracle_uncertain');
  return { ok: true, price: { price, conf } };
}
