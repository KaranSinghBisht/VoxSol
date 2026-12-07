import { TOKENS, tokenForMint } from '@voxsol/intents/tokens';
import { amountPhrase, movementSentence, recipientNames, recipientShortAddresses } from './clauses';
import { assertNoAddressLike } from './guard';
import { PHRASES } from './phrases';
import { spokenTicker } from './tickers';
import {
  assertLanguage,
  assertMode,
  type AccountDeposit,
  type BalanceDiff,
  type Language,
  type PreviewMode,
  type Voice,
} from './types';
import { assertBalanceDiff } from './validate';

/**
 * "No tokens leave or arrive" and "no cost" are different facts, so each gets
 * its own words. The fee is paid in lamports, read as SOL with the registry's
 * 9 decimals.
 */
function networkFeeSentence(diff: BalanceDiff, voice: Voice): string {
  const phrases = PHRASES[voice.lang];
  const { lamports, value } = diff.networkFee;
  if (lamports === 0n) return phrases.noFee;
  const amount = { mint: TOKENS.SOL.mint, baseUnits: lamports, value };
  const fee = amountPhrase(amount, 'leaving', voice);
  if (diff.movements.length === 0) return phrases.feeOnly(fee, voice.mode);
  return phrases.networkFee(fee, voice.mode);
}

/**
 * Whose account the deposit opens and who keeps the SOL: the contact the
 * tokens go to in a send, the user in a swap. The token is named the way the
 * rest of the preview names it: its symbol on screen, its spoken name aloud.
 */
function depositSentence(diff: BalanceDiff, deposit: AccountDeposit, voice: Voice): string {
  const { lamports, value, holder, mint } = deposit;
  const amount = amountPhrase(
    { mint: TOKENS.SOL.mint, baseUnits: lamports, value },
    'leaving',
    voice,
  );
  const symbol = tokenForMint(mint) ?? 'SOL';
  const token = voice.mode === 'text' ? symbol : spokenTicker(symbol, voice.lang);
  const name = holder === 'recipient' ? (recipientNames(diff)[0] ?? null) : null;
  return PHRASES[voice.lang].accountDeposit(amount, token, name, voice.mode);
}

function feeSentences(diff: BalanceDiff, voice: Voice): string[] {
  const sentences = [networkFeeSentence(diff, voice)];
  if (diff.routingFee !== undefined) {
    const fee = amountPhrase(diff.routingFee, 'leaving', voice);
    sentences.push(PHRASES[voice.lang].routingFee(fee, voice.mode));
  }
  if (diff.accountDeposit !== undefined)
    sentences.push(depositSentence(diff, diff.accountDeposit, voice));
  return sentences;
}

/**
 * Describes a simulated balance change in a few short sentences. Text states
 * exact amounts and names each recipient with a short address:
 * "You send 1,000.01 SOL (about ₹1,50,00,000) to Mummy (7xKX…gAsU). Network
 * fee: 0.000005 SOL (about ₹0.03)." Speech rounds to stay listenable, says
 * "at most" or "at least" whenever it rounds, and names the contact only.
 * The output guard checks each recipient's name with the contact-name rule
 * from @voxsol/intents, the same rule validation applied, and everything
 * else strictly.
 */
/** Deeper than any balance diff goes; a cycle would recurse forever without it. */
const MAX_DEPTH = 8;

/**
 * A private copy of the caller's diff, with every field read exactly once.
 * Validation and rendering both use the copy, so an object whose fields
 * answer differently each time (a getter, a Proxy) can't show validation one
 * token and the user another.
 */
function copyPlainData(value: unknown, depth: number): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (depth >= MAX_DEPTH) throw new TypeError('diff is nested too deeply to be a balance diff.');
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    return items.map((item) => copyPlainData(item, depth + 1));
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, copyPlainData(item, depth + 1)]),
  );
}

export function describeBalanceDiff(input: BalanceDiff, lang: Language, mode: PreviewMode): string {
  assertLanguage(lang);
  assertMode(mode);
  const diff = copyPlainData(input, 0);
  assertBalanceDiff(diff);
  const voice: Voice = { lang, mode };
  const { fullStop } = PHRASES[lang];
  const sentences = [movementSentence(diff, voice), ...feeSentences(diff, voice)];
  const text = sentences.map((sentence) => `${sentence}${fullStop}`).join(' ');
  const shortAddresses = mode === 'text' ? recipientShortAddresses(diff) : [];
  return assertNoAddressLike(text, { shortAddresses, names: recipientNames(diff) });
}
