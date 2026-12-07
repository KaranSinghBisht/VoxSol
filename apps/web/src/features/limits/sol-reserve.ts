import { baseUnitsToDecimal } from '@voxsol/intents/base-units';

/**
 * Swaps and sends never touch the last 0.005 SOL in the main wallet, so the
 * user can always pay the fee to stop the AI or move their money (PLAN.md
 * section 2, "A SOL reserve").
 */
export const SOL_RESERVE_LAMPORTS = 5_000_000n;

const SOL_DECIMALS = 9;

/** How a transaction moves the wallet's SOL, in lamports. */
export interface SolFlow {
  /** The wallet's SOL balance before the transaction. */
  readonly balance: bigint;
  /** SOL the transaction moves out: the amount sent, or swapped from SOL. 0n for a token send or a swap from a token. */
  readonly outgoing: bigint;
  /**
   * Everything else it takes in SOL: the network and priority fees, and the
   * rent of any account it creates and doesn't close. 0n when someone else
   * pays, as in Jupiter's gasless swaps.
   */
  readonly fees: bigint;
  /** SOL it is sure to bring in, such as a swap's minimum output when that is SOL. Defaults to 0n. */
  readonly incoming?: bigint;
}

export type ReserveVerdict =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'sol_reserve';
      /** The most SOL that could go out with these fees, in lamports; 0n when none can. */
      readonly largestOutgoing: bigint;
    };

/**
 * The largest amount of SOL that can go out while the reserve and the fees
 * stay covered: the answer to "send everything" (or "swap all my SOL"). 0n
 * when the balance doesn't cover the reserve and the fees.
 */
export function largestSolOutgoing(balance: bigint, fees: bigint): bigint {
  assertLamports(balance, fees);
  const spare = balance - fees - SOL_RESERVE_LAMPORTS;
  return spare > 0n ? spare : 0n;
}

/**
 * Whether a transaction leaves the reserve in place. It passes when the
 * wallet holds at least 0.005 SOL afterwards, or when it ends with no less
 * SOL than it started with, so a wallet already under the reserve can still
 * swap into SOL or receive.
 */
export function checkSolReserve(flow: SolFlow): ReserveVerdict {
  const { balance, outgoing, fees, incoming = 0n } = flow;
  assertLamports(balance, outgoing, fees, incoming);
  const after = balance - outgoing - fees + incoming;
  if (after >= balance || after >= SOL_RESERVE_LAMPORTS) return { ok: true };
  return {
    ok: false,
    reason: 'sol_reserve',
    largestOutgoing: largestSolOutgoing(balance + incoming, fees),
  };
}

/**
 * The flow to check once the transaction has been simulated: the exact SOL
 * balance before and after, rent and fees included, so nothing is estimated.
 */
export function simulatedSolFlow(before: bigint, after: bigint): SolFlow {
  return after <= before
    ? { balance: before, outgoing: before - after, fees: 0n }
    : { balance: before, outgoing: 0n, fees: 0n, incoming: after - before };
}

/** A key under "Limits" in the message files, and the amount to put in it. */
export type ReserveMessage =
  | { readonly key: 'sol_reserve'; readonly values: { readonly max: string } }
  | { readonly key: 'sol_reserve_empty' };

/** The message for a refusal: how much SOL can go, or that none can. */
export function reserveMessage(verdict: Extract<ReserveVerdict, { ok: false }>): ReserveMessage {
  if (verdict.largestOutgoing === 0n) return { key: 'sol_reserve_empty' };
  return {
    key: 'sol_reserve',
    values: { max: baseUnitsToDecimal(verdict.largestOutgoing, SOL_DECIMALS) },
  };
}

/** Negative lamports are a bug in the caller, not something to refuse politely. */
function assertLamports(...values: readonly bigint[]): void {
  if (values.some((value) => value < 0n)) throw new RangeError('Lamports cannot be negative.');
}
