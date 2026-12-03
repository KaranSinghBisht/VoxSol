import { amountPhrase, movementSentence, recipientShortAddresses } from './clauses';
import { assertNoAddressLike } from './guard';
import { PHRASES } from './phrases';
import {
  assertLanguage,
  assertMode,
  type BalanceDiff,
  type Language,
  type PreviewMode,
  type Voice,
} from './types';
import { assertBalanceDiff } from './validate';

/** Lamports per SOL, as decimals: the network fee is paid in SOL. */
const SOL_DECIMALS = 9;

/** "No tokens leave or arrive" and "no cost" are different facts, so each gets its own words. */
function networkFeeSentence(diff: BalanceDiff, voice: Voice): string {
  const phrases = PHRASES[voice.lang];
  const { lamports, value } = diff.networkFee;
  if (lamports === 0n) return phrases.noFee;
  const amount = { symbol: 'SOL', baseUnits: lamports, decimals: SOL_DECIMALS, value } as const;
  const fee = amountPhrase(amount, 'leaving', voice);
  if (diff.movements.length === 0) return phrases.feeOnly(fee, voice.mode);
  return phrases.networkFee(fee, voice.mode);
}

function feeSentences(diff: BalanceDiff, voice: Voice): string[] {
  const sentences = [networkFeeSentence(diff, voice)];
  if (diff.routingFee !== undefined) {
    const fee = amountPhrase(diff.routingFee, 'leaving', voice);
    sentences.push(PHRASES[voice.lang].routingFee(fee, voice.mode));
  }
  return sentences;
}

/**
 * Describes a simulated balance change in a few short sentences. Text states
 * exact amounts and names each recipient with a short address:
 * "You send 1,000.01 SOL (about ₹1,50,00,000) to Mummy (7xKX…gAsU). Network
 * fee: 0.000005 SOL (about ₹0.03)." Speech rounds to stay listenable, says
 * "at most" or "at least" whenever it rounds, and names the contact only.
 */
export function describeBalanceDiff(diff: BalanceDiff, lang: Language, mode: PreviewMode): string {
  assertLanguage(lang);
  assertMode(mode);
  assertBalanceDiff(diff);
  const voice: Voice = { lang, mode };
  const { fullStop } = PHRASES[lang];
  const sentences = [movementSentence(diff, voice), ...feeSentences(diff, voice)];
  const text = sentences.map((sentence) => `${sentence}${fullStop}`).join(' ');
  const shortAddresses = mode === 'text' ? recipientShortAddresses(diff) : [];
  return assertNoAddressLike(text, { shortAddresses });
}
