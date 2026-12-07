import { baseUnitsToDecimal } from '@voxsol/intents/base-units';

/**
 * The SOL reserve (PLAN.md section 2), as decided on 7 Dec 2026. The rule,
 * word for word, so it can be compared with the transaction checker that
 * enforces it on the simulated result:
 *
 *   SOL the user spends other than the network fee and priority fee
 *   (transfers, wraps, account deposits) must leave at least 0.005 SOL in the
 *   wallet; the network and priority fee itself may come out of the reserve,
 *   up to the fee cap.
 *
 * So a wallet already under the reserve can still move its tokens out: the
 * reserve exists to pay fees.
 */
export const SOL_RESERVE_LAMPORTS = 5_000_000n;

/**
 * The most a transaction's network and priority fee may be: 0.001 SOL, 200
 * times the 5,000-lamport base fee of one signature. A placeholder until the
 * transaction checker sets its fee limit, which this must then equal.
 */
export const FEE_CAP_LAMPORTS = 1_000_000n;

const SOL_DECIMALS = 9;

/** How a transaction spends the wallet's SOL, in lamports. */
export interface SolSpend {
  /** The wallet's SOL balance before the transaction. */
  readonly balance: bigint;
  /**
   * SOL spent other than the fee: the amount sent, or swapped from SOL, SOL
   * wrapped, and the deposit of any account the transaction creates and
   * doesn't close. 0n for a token send to an existing token account.
   */
  readonly outgoing: bigint;
  /** The network fee plus the priority fee. 0n when someone else pays, as in Jupiter's gasless swaps. */
  readonly fee: bigint;
}

export type ReserveVerdict =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'sol_reserve';
      /** The most SOL that could be spent other than the fee, in lamports; 0n when none can. */
      readonly largestOutgoing: bigint;
    }
  | { readonly ok: false; readonly reason: 'fee_over_cap' }
  /** The transaction spends nothing but its fee, and the wallet can't pay even that. */
  | { readonly ok: false; readonly reason: 'fee_short' };

/**
 * The most SOL a transaction may spend other than its fee: everything above
 * the reserve, since the fee may come out of the reserve. The answer to
 * "send everything" (or "swap all my SOL"); 0n at or under the reserve.
 */
export function largestSolOutgoing(balance: bigint): bigint {
  assertLamports(balance);
  return balance > SOL_RESERVE_LAMPORTS ? balance - SOL_RESERVE_LAMPORTS : 0n;
}

/** Whether a transaction keeps to the rule above. */
export function checkSolReserve({ balance, outgoing, fee }: SolSpend): ReserveVerdict {
  assertLamports(balance, outgoing, fee);
  if (fee > FEE_CAP_LAMPORTS) return { ok: false, reason: 'fee_over_cap' };
  if (outgoing > 0n && balance - outgoing < SOL_RESERVE_LAMPORTS) {
    return { ok: false, reason: 'sol_reserve', largestOutgoing: largestSolOutgoing(balance) };
  }
  // With the reserve left, the fee always fits (the cap is under the reserve); this catches only a fee alone.
  if (outgoing + fee > balance) return { ok: false, reason: 'fee_short' };
  return { ok: true };
}

/**
 * The spend to check once the transaction has been simulated: the exact SOL
 * balance before and after, and the fee the transaction sets. Whatever else
 * left the wallet (transfers, wraps, deposits) is the outgoing part; a
 * transaction that brought SOL in has none.
 */
export function simulatedSolSpend(before: bigint, after: bigint, fee: bigint): SolSpend {
  assertLamports(before, after, fee);
  const spent = before - after - fee;
  return { balance: before, outgoing: spent > 0n ? spent : 0n, fee };
}

/** A key under "Limits" in the message files, and the amount to put in it. */
export type ReserveMessage =
  | { readonly key: 'sol_reserve'; readonly values: { readonly max: string } }
  | { readonly key: 'sol_reserve_empty' }
  | { readonly key: 'fee_over_cap' }
  | { readonly key: 'fee_short' };

/**
 * The message for a refusal: how much SOL can go, that none can above the
 * reserve, that the fee is too high, or that the wallet can't pay the fee.
 */
export function reserveMessage(verdict: Extract<ReserveVerdict, { ok: false }>): ReserveMessage {
  if (verdict.reason !== 'sol_reserve') return { key: verdict.reason };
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
