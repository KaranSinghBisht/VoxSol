import type { Address } from '@solana/kit';
import type { Amount } from '@voxsol/intents';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { SendApproval } from '@voxsol/solana/verify';
import { NO_PRICES, resolveSendAmount, type PriceSnapshot } from './amount';
import { MAX_RECIPIENT_ACCOUNT_DEPOSIT, SEND_FEE_CEILING } from './ceilings';
import type { SendFacts } from './contract';

/** What the user chose: a contact from the verified book, a token, and an amount as typed. */
export interface SendChoice {
  /** The contact exactly as the address book verified in this browser holds it. */
  readonly contact: { readonly name: string; readonly address: Address };
  readonly token: TokenSymbol;
  /** As typed: a token amount, or a value in rupees or dollars. */
  readonly amount: Amount;
}

/** What differs between the server's transaction and the user's choice. */
export const MISMATCHES = ['recipient', 'token', 'amount'] as const;
export type Mismatch = (typeof MISMATCHES)[number];

export type ApprovalOutcome =
  | { readonly ok: true; readonly approval: SendApproval }
  | { readonly ok: false; readonly mismatch: Mismatch };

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
 * dollars, the token amount. It is accepted only when converting the typed
 * value at the server's stated prices, held to the cap's price bands, gives
 * exactly the server's figure; the approval sheet then shows that exact
 * token amount as the thing being approved.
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
