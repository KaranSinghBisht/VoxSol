import type { Address } from '@solana/kit';
import type { Amount } from '@voxsol/intents';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { SendApproval } from '@voxsol/solana/verify';
import { NO_PRICES, resolveSendAmount, type PriceSnapshot } from './amount';
import { MAX_RECIPIENT_ACCOUNT_DEPOSIT, SEND_FEE_CEILING } from './ceilings';
import type { SendFacts } from './contract';
import { inBand, INR_PER_USD_ACCEPTED, STABLE_USD_BAND, takesCurrencyAmount } from './rate-bands';

/** What the user chose: a contact from the verified book, a token, and an amount as typed. */
export interface SendChoice {
  /** The contact exactly as the address book verified in this browser holds it. */
  readonly contact: { readonly name: string; readonly address: Address };
  readonly token: TokenSymbol;
  /** As typed: a token amount, or a value in rupees or dollars. */
  readonly amount: Amount;
}

/**
 * What differs between the server's transaction and the user's choice, or
 * the browser's own reading of the chain: `lifetime` is a transaction the
 * server says lives longer than any blockhash this browser has seen can.
 */
export const MISMATCHES = ['recipient', 'token', 'amount', 'lifetime'] as const;
export type Mismatch = (typeof MISMATCHES)[number];

/**
 * Why the browser won't convert a rupee or dollar amount (rate-bands.ts):
 * the token isn't pegged to the dollar, or the server's price or rate is
 * outside the bands compiled into the bundle.
 */
export const VALUATION_REFUSALS = ['token_not_pegged', 'rate_out_of_band'] as const;
export type ValuationRefusal = (typeof VALUATION_REFUSALS)[number];

export type ApprovalOutcome =
  | { readonly ok: true; readonly approval: SendApproval }
  | { readonly ok: false; readonly mismatch: Mismatch }
  | { readonly ok: false; readonly valuation: ValuationRefusal };

/** What the server said it built, and the prices it said it used. Compared, never copied. */
export interface ServerClaim {
  readonly facts: SendFacts;
  readonly prices: PriceSnapshot;
}

/**
 * The approval the browser checks the server's transaction against, and the
 * one the user approves.
 *
 * It is built only from the user's own input (the token, the amount as
 * typed), the address book verified in this browser (the contact's address
 * for the name the user chose), the token registry (mint, decimals) and the
 * Privy session's wallet, plus the app's own ceilings for the fee and the
 * deposit. It must never read the recipient, the token, the mint, the
 * wallet or a ceiling from the server's answer: the check exists to catch a
 * hacked or wrong server, and an approval made of the server's own facts
 * would pass whatever the server sent. The server's facts are only
 * compared, and any difference refuses (`recipient`, `token`, `amount`).
 *
 * One figure does come from the server: for an amount typed in rupees or
 * dollars, the token amount. That is allowed only for USDC or USDT, only
 * when the server's price for it and its rupee rate sit inside the bands
 * compiled into this bundle (rate-bands.ts), and only when converting the
 * typed value at those prices gives exactly the server's figure; the sheet
 * then shows what was typed, the rate, and that exact token amount.
 */
export function approvalFor(
  choice: SendChoice,
  wallet: Address,
  claim: ServerClaim,
): ApprovalOutcome {
  const { facts } = claim;
  if (facts.recipient !== choice.contact.address) return { ok: false, mismatch: 'recipient' };
  if (facts.token !== choice.token || facts.mint !== TOKENS[choice.token].mint) {
    return { ok: false, mismatch: 'token' };
  }
  const refusal = valuationRefusal(choice, claim.prices);
  if (refusal !== null) return { ok: false, valuation: refusal };
  const prices = choice.amount.unit === 'token' ? NO_PRICES : claim.prices;
  const amount = resolveSendAmount(choice.amount, choice.token, prices);
  if (!amount.ok || amount.baseUnits !== BigInt(facts.amount)) {
    return { ok: false, mismatch: 'amount' };
  }
  return {
    ok: true,
    approval: {
      kind: 'send',
      wallet,
      token: choice.token,
      amount: amount.baseUnits,
      recipient: choice.contact.address,
      maxNetworkFee: SEND_FEE_CEILING,
      accountDeposit: choice.token === 'SOL' ? 0n : MAX_RECIPIENT_ACCOUNT_DEPOSIT,
    },
  };
}

/** Why a rupee or dollar amount can't be converted here, or null for a token amount or a good one. */
export function valuationRefusal(
  choice: SendChoice,
  prices: PriceSnapshot,
): ValuationRefusal | null {
  const { unit } = choice.amount;
  if (unit === 'token') return null;
  if (!takesCurrencyAmount(choice.token)) return 'token_not_pegged';
  if (!inBand(prices.usdPrices[choice.token], STABLE_USD_BAND)) return 'rate_out_of_band';
  if (unit === 'inr' && !inBand(prices.inrPerUsd, INR_PER_USD_ACCEPTED)) return 'rate_out_of_band';
  return null;
}

/**
 * A fresh transaction's facts against the approval already made: the same
 * recipient, token and amount, or the mismatch. A reissue never changes
 * what is sent, only the blockhash (and with it, possibly, the deposit).
 */
export function sameSend(approval: SendApproval, facts: SendFacts): Mismatch | null {
  if (facts.recipient !== approval.recipient) return 'recipient';
  if (facts.token !== approval.token || facts.mint !== TOKENS[approval.token].mint) return 'token';
  return BigInt(facts.amount) === approval.amount ? null : 'amount';
}
