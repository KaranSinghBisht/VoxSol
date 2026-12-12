import type { Address } from '@solana/kit';
import { gatePay, gateTrade } from '../gate/spend';
import type { PayAsk, SpendDeps, SpendResult, TradeAsk } from '../gate/spend-types';
import { fetchRoute, toTradeAsk } from './offer-post';
import { excludedNext } from './retry';
import type { SolPricePair } from './sol-amount';

/** The ask the sheet was built from. A later check uses this same ask, not a new route. */
export interface StoredAsk {
  readonly role: 'pay' | 'trade';
  readonly pay: PayAsk | null;
  readonly trade: TradeAsk | null;
  readonly contact: Address | null;
  /** The ask id captured when the sheet opened. Later form copies do not change it. */
  readonly requestId: string | null;
  /** The SOL pair the amount was priced with, or null when the ask is not SOL in rupees. */
  readonly sol: SolPricePair | null;
}

/** The same pay or route the sheet showed. A caller-named role is never added here. */
export function gateStored(deps: SpendDeps, stored: StoredAsk): Promise<SpendResult> {
  if (stored.pay !== null) return gatePay(deps, stored.pay);
  if (stored.trade !== null) return gateTrade(deps, stored.trade);
  return Promise.resolve({ ok: false, code: 'invalid_input' });
}

/**
 * Builds a route, then gates it. A failed simulation asks again without
 * those exchanges, twice at most, so three builds. Any other refusal stops.
 */
export async function openTrade(
  deps: SpendDeps,
  taker: Address,
  inputMint: Address,
  outputMint: Address,
  amount: bigint,
  signal: AbortSignal,
): Promise<{ readonly result: SpendResult; readonly stored: TradeAsk | null }> {
  let excluded: readonly string[] = [];
  let last: SpendResult = { ok: false, code: 'simulation_unavailable' };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (signal.aborted) return { result: last, stored: null };
    const routed = await oneRoute(deps, taker, inputMint, outputMint, amount, excluded, signal);
    if (routed.kind === 'stop') return { result: routed.result, stored: routed.stored };
    const next = excludedNext(routed.venues, excluded, attempt);
    if (next === null) return { result: routed.result, stored: routed.stored };
    excluded = next;
    last = routed.result;
  }
  return { result: last, stored: null };
}

type Routed =
  | { readonly kind: 'stop'; readonly result: SpendResult; readonly stored: TradeAsk | null }
  | {
      readonly kind: 'retry';
      readonly result: SpendResult;
      readonly stored: TradeAsk;
      readonly venues: readonly string[];
    };

async function oneRoute(
  deps: SpendDeps,
  taker: Address,
  inputMint: Address,
  outputMint: Address,
  amount: bigint,
  excluded: readonly string[],
  signal: AbortSignal,
): Promise<Routed> {
  const route = await fetchRoute(
    { inputMint, outputMint, amount: amount.toString(), taker, exclude: excluded },
    signal,
  );
  if (route === null)
    return { kind: 'stop', result: { ok: false, code: 'simulation_unavailable' }, stored: null };
  const ask = toTradeAsk(route, amount, { input: inputMint, output: outputMint });
  if (ask === null)
    return { kind: 'stop', result: { ok: false, code: 'invalid_input' }, stored: null };
  const result = await gateTrade(deps, ask);
  if (result.ok || result.code !== 'simulation_failed')
    return { kind: 'stop', result, stored: ask };
  return { kind: 'retry', result, stored: ask, venues: route.venues };
}
