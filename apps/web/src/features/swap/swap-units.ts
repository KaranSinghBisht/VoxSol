import type { TokenSymbol } from '@voxsol/intents/tokens';
import { takesCurrencyAmount } from '@/features/send/rate-bands';
import type { SwapChoice } from './approval';

type Unit = SwapChoice['amount']['unit'];

/**
 * The units the swap form offers. A prefilled rupee or dollar unit stays in
 * the list, so it is not silently rewritten as a token amount.
 */
export function swapUnits(from: TokenSymbol, pinned: Unit | null): readonly Unit[] {
  const units: readonly Unit[] = takesCurrencyAmount(from) ? ['token', 'inr', 'usd'] : ['token'];
  if (pinned === null || units.includes(pinned)) return units;
  return [...units, pinned];
}

/** Rupees or dollars are only a real amount for USDC and USDT. SOL is refused. */
export function swapUnitAccepted(from: TokenSymbol, unit: Unit): boolean {
  return unit === 'token' || takesCurrencyAmount(from);
}
