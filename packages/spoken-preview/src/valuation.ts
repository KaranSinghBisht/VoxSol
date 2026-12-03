import { formatInr, inrToWords } from './inr';
import { roundToPaise } from './numbers';
import { PHRASES } from './phrases';
import type { Currency, Language, PreviewMode, Valuation } from './types';

/** "About" rupees: whole rupees from ₹1 up, paise below that. */
function approximateInr(amount: number): number {
  return amount >= 1 ? Math.round(amount) : roundToPaise(amount);
}

function inrPhrase(amount: number, lang: Language, mode: PreviewMode): string {
  const phrases = PHRASES[lang];
  const approx = approximateInr(amount);
  if (amount > 0 && approx === 0) return phrases.lessThanPaisa[mode];
  const words = mode === 'text' ? formatInr(approx) : inrToWords(approx, lang);
  return `${phrases.about} ${words}`;
}

/** One phrase builder per currency: adding a currency fails to compile until it has one. */
const PHRASE_FOR: Readonly<
  Record<Currency, (amount: number, lang: Language, mode: PreviewMode) => string>
> = { INR: inrPhrase };

/**
 * What an amount is worth, as an estimate: "about ₹3,450" or "about three
 * thousand four hundred fifty rupees". A null valuation reads "price unavailable".
 */
export function valuationPhrase(
  value: Valuation | null,
  lang: Language,
  mode: PreviewMode,
): string {
  if (value === null) return PHRASES[lang].priceUnavailable;
  return PHRASE_FOR[value.currency](value.amount, lang, mode);
}
