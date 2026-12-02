import { assertNoAddressLike } from './guard';
import { formatInr, inrToWords } from './inr';
import { roundToPaise } from './numbers';
import { PHRASES } from './phrases';
import { formatTokenAmount, tokenAmountToWords } from './token-amount';
import {
  assertLanguage,
  assertMode,
  type BalanceDiff,
  type Language,
  type PreviewMode,
  type TokenFlow,
  type TokenRounding,
} from './types';
import { assertBalanceDiff } from './validate';

/** "About" values: whole rupees from ₹1 up, paise below that. */
function approximateInr(value: number): number {
  return value >= 1 ? Math.round(value) : roundToPaise(value);
}

function inrPhrase(value: number | null, lang: Language, mode: PreviewMode): string {
  const phrases = PHRASES[lang];
  if (value === null) return phrases.priceUnavailable;
  const approx = approximateInr(value);
  if (value > 0 && approx === 0) return phrases.lessThanPaisa[mode];
  const amount = mode === 'text' ? formatInr(approx) : inrToWords(approx, lang);
  return `${phrases.about} ${amount}`;
}

function flowPhrase(
  flow: TokenFlow,
  rounding: TokenRounding,
  lang: Language,
  mode: PreviewMode,
): string {
  const value = inrPhrase(flow.inr, lang, mode);
  if (mode === 'text') return `${formatTokenAmount(flow.amount, flow.symbol, rounding)} (${value})`;
  const aside = flow.inr === null ? '' : PHRASES[lang].aside;
  return `${tokenAmountToWords(flow.amount, flow.symbol, lang, rounding)}, ${aside}${value}`;
}

/** "A and B", "A, B and C"; in speech a comma also closes each rupee aside. */
function joinList(items: readonly string[], lang: Language, mode: PreviewMode): string {
  const last = items.at(-1);
  if (last === undefined) throw new RangeError('Cannot join an empty list.');
  if (items.length === 1) return last;
  const and = PHRASES[lang].and;
  const separator = mode === 'speech' ? `, ${and} ` : ` ${and} `;
  return `${items.slice(0, -1).join(', ')}${separator}${last}`;
}

function listFlows(
  flows: readonly TokenFlow[],
  rounding: TokenRounding,
  lang: Language,
  mode: PreviewMode,
): string {
  const phrases = flows.map((flow) => flowPhrase(flow, rounding, lang, mode));
  return joinList(phrases, lang, mode);
}

/** What leaves rounds up and what arrives rounds down, so the sentence never promises more. */
function movementSentence(diff: BalanceDiff, lang: Language, mode: PreviewMode): string {
  const phrases = PHRASES[lang];
  const hasLeaving = diff.leaving.length > 0;
  const hasArriving = diff.arriving.length > 0;
  if (!hasLeaving && !hasArriving) return phrases.nothingMoves;
  if (!hasArriving) return phrases.send(listFlows(diff.leaving, 'up', lang, mode), mode);
  const arriving = listFlows(diff.arriving, 'down', lang, mode);
  if (!hasLeaving) return phrases.receiveOnly(arriving, mode);
  const send = phrases.send(listFlows(diff.leaving, 'up', lang, mode), mode);
  return phrases.sendAndReceive(send, phrases.receive(arriving, mode), mode);
}

function feeSentences(diff: BalanceDiff, lang: Language, mode: PreviewMode): string[] {
  const phrases = PHRASES[lang];
  const fee = diff.networkFeeInr;
  const sentences = [fee === 0 ? phrases.noFee : phrases.networkFee(inrPhrase(fee, lang, mode))];
  if (diff.routingFee !== undefined) {
    // A fee is a cost, so it rounds up like everything else that leaves.
    sentences.push(phrases.routingFee(flowPhrase(diff.routingFee, 'up', lang, mode), mode));
  }
  return sentences;
}

/**
 * Describes a simulated balance change in a few short sentences.
 * English text: "You send 0.5 SOL (about ₹3,450) and receive at least
 * 41.2 USDC (about ₹3,812). Network fee about ₹1."
 */
export function describeBalanceDiff(diff: BalanceDiff, lang: Language, mode: PreviewMode): string {
  assertLanguage(lang);
  assertMode(mode);
  assertBalanceDiff(diff);
  const { fullStop } = PHRASES[lang];
  const sentences = [movementSentence(diff, lang, mode), ...feeSentences(diff, lang, mode)];
  return assertNoAddressLike(sentences.map((sentence) => `${sentence}${fullStop}`).join(' '));
}
