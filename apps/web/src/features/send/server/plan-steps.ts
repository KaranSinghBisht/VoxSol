import 'server-only';
import type { Address } from '@solana/kit';
import { contactNameKey, contactNameProblem } from '@voxsol/intents/contact-name';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { Amount } from '@voxsol/intents';
import { checkTransactionCap } from '@/features/limits/beta-cap';
import { describeError } from '@/observability/error-detail';
import { NO_PRICES, resolveSendAmount, rupeesText, type PriceSnapshot } from '../amount';
import type { SendError } from '../contract';
import { takesCurrencyAmount } from '../rate-bands';
import type { PricedSnapshot, SendServerDeps, SendUser, ServerBook, ServerContact } from './deps';
import type { Issue } from './issue';
import { bandedPrices } from './records';

export type WalletCheck =
  | { readonly ok: true; readonly wallet: Address }
  | { readonly ok: false; readonly error: SendError };

/**
 * The user's wallet for a send: onboarded (the first-use screen is only a
 * courtesy, so the server checks), with a stored wallet that is the one
 * the browser's session posted.
 */
export function walletFor(user: SendUser, posted: string | null): WalletCheck {
  if (!user.onboarded) return { ok: false, error: 'onboarding_required' };
  if (user.wallet === null || (posted !== null && user.wallet !== posted)) {
    return { ok: false, error: 'wrong_wallet' };
  }
  return { ok: true, wallet: user.wallet };
}

/**
 * The contact a send names, from the server's own copy of the signed book:
 * found by contactNameKey (case and look-alikes folded, as the book's
 * uniqueness rule compares names), only when exactly one live contact has
 * that key and its name passes today's rule, as the browser requires too.
 */
export function contactFor(book: ServerBook, name: string): ServerContact | null {
  const key = contactNameKey(name);
  const matches = book.contacts.filter((contact) => contactNameKey(contact.name) === key);
  const [only] = matches;
  if (matches.length !== 1 || only === undefined) return null;
  return contactNameProblem(only.name) === null ? only : null;
}

/** The book's change must be the one the browser verified, then the contact must be in it. */
export function contactInBook(
  book: ServerBook,
  bookChange: number,
  name: string,
): ServerContact | SendError {
  if (book.change !== bookChange) return 'book_mismatch';
  return contactFor(book, name) ?? 'unknown_contact';
}

/** The send's amount in base units, valued under the beta cap with the prices it used. */
export interface ValuedSend {
  readonly amount: bigint;
  /** The prices under their bands, as the cap valued them: kept for previews and the ledger. */
  readonly prices: PriceSnapshot;
  readonly inrPerUsd: number;
  readonly paise: bigint;
  readonly pricedAt: number;
}

async function loadPrices(
  deps: Pick<SendServerDeps, 'prices' | 'clock' | 'log'>,
): Promise<PricedSnapshot> {
  try {
    return await deps.prices();
  } catch (error) {
    // No prices refuses the send below (value_unknown); the line says why.
    deps.log('send.prices_unavailable', { error: describeError(error) });
    return { ...NO_PRICES, pricedAt: deps.clock() };
  }
}

/**
 * The amount in base units (a token amount exactly; rupees or dollars at
 * the price, rounded down), then the beta cap on its value in rupees. No
 * usable price or rate refuses (`value_unknown`): the cap can't be checked.
 */
export async function valueSend(
  deps: Pick<SendServerDeps, 'prices' | 'clock' | 'log'>,
  token: TokenSymbol,
  requested: Amount,
): Promise<Issue<ValuedSend>> {
  // The browser converts rupees and dollars only for a dollar-pegged token (rate-bands.ts).
  if (requested.unit !== 'token' && !takesCurrencyAmount(token)) {
    return { ok: false, body: { error: 'token_amount_required' } };
  }
  const prices = await loadPrices(deps);
  const amount = resolveSendAmount(requested, token, prices);
  if (!amount.ok) return { ok: false, body: { error: amount.reason } };
  const usdPrice = prices.usdPrices[token];
  const verdict = checkTransactionCap({
    symbol: token,
    baseUnits: amount.baseUnits,
    usdPrice,
    inrPerUsd: prices.inrPerUsd,
  });
  if (!verdict.ok) {
    return verdict.reason === 'over_cap'
      ? { ok: false, body: { error: 'over_cap', valueInr: rupeesText(verdict.valuePaise) } }
      : { ok: false, body: { error: 'value_unknown' } };
  }
  const banded = bandedPrices(prices);
  if (banded.inrPerUsd === null) return { ok: false, body: { error: 'value_unknown' } };
  return {
    ok: true,
    value: {
      amount: amount.baseUnits,
      prices: banded,
      inrPerUsd: banded.inrPerUsd,
      paise: verdict.valuePaise,
      pricedAt: prices.pricedAt,
    },
  };
}
