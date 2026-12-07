import type { CapVerdict } from './beta-cap';

/**
 * How a refusal under the beta cap is put to the user, as a key under
 * "Limits" in the message files and the amounts to format into it.
 *
 * The cap is a rupee amount for everyone, so it is always stated in rupees.
 * A user who shows another currency also hears its rough value in that
 * currency, and the transaction's value in that currency, which is what
 * their preview shows: "The beta allows up to ₹10,000 (about €96) in one
 * transaction. This one is worth about €130." The screen formats each
 * amount with its own currency formatter.
 */
export type CapMessage =
  | {
      readonly key: 'over_cap';
      /** Rupees. */
      readonly amounts: { readonly cap: number; readonly value: number };
    }
  | {
      readonly key: 'over_cap_converted';
      /** `cap` in rupees; `capLocal` and `valueLocal` in `currency`. */
      readonly amounts: {
        readonly cap: number;
        readonly capLocal: number;
        readonly valueLocal: number;
      };
      readonly currency: string;
    }
  | { readonly key: 'value_unknown' };

/**
 * The message for a refused cap check. `usdRates` is the exchange-rate
 * table the portfolio uses: units of each currency per US dollar, USD itself
 * not listed. Without a rate for the user's currency, the rupee version is
 * used.
 */
export function capMessage(
  verdict: Extract<CapVerdict, { ok: false }>,
  currency: string,
  usdRates: Readonly<Record<string, number>>,
): CapMessage {
  if (verdict.reason === 'value_unknown') return { key: 'value_unknown' };
  // Rupees as numbers, for formatting only: the cap itself was checked in paise.
  const rupees = { cap: rupeesOf(verdict.capPaise), value: rupeesOf(verdict.valuePaise) };
  if (currency === 'INR') return { key: 'over_cap', amounts: rupees };
  const perRupee = unitsPerRupee(currency, usdRates);
  if (perRupee === null) return { key: 'over_cap', amounts: rupees };
  return {
    key: 'over_cap_converted',
    amounts: {
      cap: rupees.cap,
      capLocal: rupees.cap * perRupee,
      valueLocal: rupees.value * perRupee,
    },
    currency,
  };
}

function rupeesOf(paise: bigint): number {
  return Number(paise) / 100;
}

/** Units of `currency` per rupee, through the dollar, or null without both rates. */
function unitsPerRupee(
  currency: string,
  usdRates: Readonly<Record<string, number>>,
): number | null {
  const perUsd = currency === 'USD' ? 1 : rateOf(usdRates, currency);
  const inrPerUsd = rateOf(usdRates, 'INR');
  return perUsd === null || inrPerUsd === null ? null : perUsd / inrPerUsd;
}

function rateOf(rates: Readonly<Record<string, number>>, code: string): number | null {
  const rate = Object.hasOwn(rates, code) ? rates[code] : undefined;
  return rate !== undefined && Number.isFinite(rate) && rate > 0 ? rate : null;
}
