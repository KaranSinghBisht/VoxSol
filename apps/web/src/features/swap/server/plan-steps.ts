import 'server-only';
import type { Address } from '@solana/kit';
import type { Amount } from '@voxsol/intents';
import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import { associatedTokenAddress, mintOf, parseTokenAccount } from '@voxsol/solana/observe';
import { checkTransactionCap } from '@/features/limits/beta-cap';
import { checkSolReserve } from '@/features/limits/sol-reserve';
import { screeningLogFields } from '@/features/screening/screen';
import {
  NO_PRICES,
  resolveSendAmount,
  rupeesText,
  type PriceSnapshot,
} from '@/features/send/amount';
import type { PricedSnapshot } from '@/features/send/server/deps';
import { bandedPrices } from '@/features/send/server/records';
import { takesCurrencyAmount } from '@/features/send/rate-bands';
import { describeError } from '@/observability/error-detail';
import type { SwapError, SwapErrorBody } from '../contract';
import type { SwapServerDeps, SwapUser } from './deps';
import { ChainFault, fromChain, type Issue } from './result';

export type WalletCheck =
  | { readonly ok: true; readonly wallet: Address }
  | { readonly ok: false; readonly error: SwapError };

/** The user's wallet: onboarded, with a stored wallet that is the one the session posted. */
export function walletFor(user: SwapUser, posted: string | null): WalletCheck {
  if (!user.onboarded) return { ok: false, error: 'onboarding_required' };
  if (user.wallet === null || (posted !== null && user.wallet !== posted)) {
    return { ok: false, error: 'wrong_wallet' };
  }
  return { ok: true, wallet: user.wallet };
}

/** Screens the user's own wallet, `clear_only`: anything but clear refuses. */
export async function screenWallet(
  deps: Pick<SwapServerDeps, 'screen' | 'log'>,
  wallet: Address,
): Promise<SwapError | null> {
  let verdict;
  try {
    verdict = await deps.screen([wallet]);
  } catch {
    // The loader's own error could quote a connection string: the fixed reason is enough.
    verdict = { outcome: 'cannot_say', reason: 'list_unavailable' } as const;
  }
  if (verdict.outcome === 'clear') return null;
  deps.log('swap.screening_refused', screeningLogFields('own_wallet', verdict));
  return verdict.outcome === 'cannot_say' ? 'screening_unavailable' : 'own_wallet_blocked';
}

/** The input in base units, valued under the beta cap, with the prices it used. */
export interface ValuedSwap {
  readonly amount: bigint;
  readonly prices: PriceSnapshot;
  readonly inrPerUsd: number;
  readonly paise: bigint;
  readonly pricedAt: number;
}

async function loadPrices(deps: Pick<SwapServerDeps, 'prices' | 'clock' | 'log'>) {
  try {
    return await deps.prices();
  } catch (error) {
    deps.log('swap.prices_unavailable', { error: describeError(error) });
    return { ...NO_PRICES, pricedAt: deps.clock() } satisfies PricedSnapshot;
  }
}

/**
 * The amount offered in base units (a token amount exactly; rupees or
 * dollars only for USDC or USDT, at the price, rounded down), then the
 * beta cap on its value in rupees. No usable price refuses (`value_unknown`).
 */
export async function valueSwap(
  deps: Pick<SwapServerDeps, 'prices' | 'clock' | 'log'>,
  from: TokenSymbol,
  requested: Amount,
): Promise<Issue<ValuedSwap>> {
  if (requested.unit !== 'token' && !takesCurrencyAmount(from)) {
    return { ok: false, body: { error: 'token_amount_required' } };
  }
  const prices = await loadPrices(deps);
  const amount = resolveSendAmount(requested, from, prices);
  if (!amount.ok) return { ok: false, body: { error: amount.reason } };
  const verdict = checkTransactionCap({
    symbol: from,
    baseUnits: amount.baseUnits,
    usdPrice: prices.usdPrices[from],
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

/**
 * Whether the wallet holds the input and keeps its SOL reserve, read on the
 * server's RPC before asking Jupiter. The fee and any deposit aren't known
 * yet: the check's simulation holds them to the reserve too.
 */
export async function checkFunds(
  deps: Pick<SwapServerDeps, 'chain'>,
  wallet: Address,
  from: TokenSymbol,
  amount: bigint,
): Promise<SwapErrorBody | null> {
  const tokenAccount = from === 'SOL' ? null : await associatedTokenAddress(wallet, mintOf(from));
  const addresses = tokenAccount === null ? [wallet] : [wallet, tokenAccount];
  const snapshot = await fromChain(() => deps.chain.observation.getAccounts(addresses));
  if (snapshot.accounts.length !== addresses.length) {
    throw new ChainFault(new RangeError('The RPC answered for another number of accounts.'));
  }
  const [walletAccount, tokens] = snapshot.accounts;
  const balance = walletAccount?.lamports ?? 0n;
  if (tokenAccount !== null) {
    const held = tokens ? (parseTokenAccount(tokens)?.amount ?? 0n) : 0n;
    if (held < amount) return { error: 'insufficient_balance' };
  }
  const verdict = checkSolReserve({ balance, outgoing: from === 'SOL' ? amount : 0n, fee: 0n });
  if (verdict.ok) return null;
  if (verdict.reason !== 'sol_reserve') return { error: 'fee_short' };
  return verdict.largestOutgoing === 0n
    ? { error: 'sol_reserve' }
    : { error: 'sol_reserve', maxSol: baseUnitsToDecimal(verdict.largestOutgoing, 9) };
}
