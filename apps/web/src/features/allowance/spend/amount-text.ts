import { baseUnitsToDecimal } from '@voxsol/intents/base-units';

/** A token amount and its symbol, for a sentence. No currency is invented. */
export function amountText(baseUnits: bigint, decimals: number, symbol: string): string {
  return `${baseUnitsToDecimal(baseUnits, decimals)} ${symbol}`;
}
