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
 *   the read (the feed updates every 60 seconds or on a 0.5% move).
 *
 * Every rule fails closed: any other owner, length, discriminator, level,
 * feed, authority or exponent; a price older than MAX_PRICE_AGE_SLOTS by
 * the chain's own slots; a confidence wider than MAX_CONFIDENCE_BPS of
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
 * The oldest price used, in slots between the slot it was posted in and
 * the slot the read answered at: the feed's 60-second heartbeat (about
 * 150 slots) and room for posting, so a quiet market's last price still
 * counts and a stopped feed doesn't. Chain time only, never this device's
 * clock.
 */
export const MAX_PRICE_AGE_SLOTS = 250n;

/** The widest confidence used, in basis points of the price. It sat near 2 bps when read. */
export const MAX_CONFIDENCE_BPS = 100n;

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

/** SOL's dollar price as the feed states it, widened by its confidence: mantissas of 10^-8 dollars. */
export interface SolUsdRange {
  readonly low: bigint;
  readonly high: bigint;
}

/** An account as the browser's RPC read it: base64 data, owner and the slot the read answered at. */
export interface OracleAccount {
  readonly owner: string;
  readonly data: string;
  readonly contextSlot: bigint;
}

export type OracleReading =
  | { readonly ok: true; readonly range: SolUsdRange }
  | { readonly ok: false; readonly reason: OracleRefusal };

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

/**
 * The SOL/USD range from the feed account, or why it can't be used. With a
 * Full level the price message starts at byte 41: feed id [41, 73), price
 * at 73, conf at 81, exponent at 89, posted slot at 125.
 */
export function readSolUsd(account: OracleAccount | null): OracleReading {
  if (account === null) return refuse('oracle_unavailable');
  const bytes = bytesOf(account.data);
  if (bytes === null || !wellFormed(account, bytes)) return refuse('oracle_invalid');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const price = view.getBigInt64(73, true);
  const conf = view.getBigUint64(81, true);
  if (view.getInt32(89, true) !== PRICE_EXPONENT) return refuse('oracle_invalid');
  const posted = view.getBigUint64(125, true);
  if (posted > account.contextSlot || account.contextSlot - posted > MAX_PRICE_AGE_SLOTS) {
    return refuse('oracle_stale');
  }
  if (price < MIN_PRICE || price > MAX_PRICE) return refuse('oracle_invalid');
  if (conf * 10_000n > price * MAX_CONFIDENCE_BPS) return refuse('oracle_uncertain');
  return { ok: true, range: { low: price - conf, high: price + conf } };
}
