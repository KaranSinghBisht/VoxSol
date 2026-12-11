import { amountPhrase, movementSentence, recipientNames, recipientShortAddresses } from './clauses';
import { assertNoAddressLike } from './guard';
import { PHRASES } from './phrases';
import { DEFAULT_REGISTRY, registeredToken, type TokenRegistry } from './registry';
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
 * decimals for the fee mint.
 */
function networkFeeSentence(registry: TokenRegistry, diff: BalanceDiff, voice: Voice): string {
  const phrases = PHRASES[voice.lang];
  const { lamports, value } = diff.networkFee;
  if (lamports === 0n) return phrases.noFee;
  const amount = { mint: registry.feeMint, baseUnits: lamports, value };
  const fee = amountPhrase(registry, amount, 'leaving', voice);
  if (diff.movements.length === 0) return phrases.feeOnly(fee, voice.mode);
  return phrases.networkFee(fee, voice.mode);
}

/** The token a deposit names, the way the rest of the preview names it. */
function tokenName(registry: TokenRegistry, mint: string, voice: Voice): string {
  const token = registeredToken(registry, mint);
  return voice.mode === 'text' ? token.symbol : token.spoken[voice.lang];
}

/**
 * Whose account the deposit opens and who keeps the SOL: the contact the
 * tokens go to in a send, the user in a swap. The token is named the way the
 * rest of the preview names it: its symbol on screen, its spoken name aloud.
 */
function depositSentence(
  registry: TokenRegistry,
  diff: BalanceDiff,
  deposit: AccountDeposit,
  voice: Voice,
): string {
  const { lamports, value, holder, mint } = deposit;
  const amount = amountPhrase(
    registry,
    { mint: registry.feeMint, baseUnits: lamports, value },
    'leaving',
    voice,
  );
  const token = tokenName(registry, mint, voice);
  const name = holder === 'recipient' ? (recipientNames(diff)[0] ?? null) : null;
  return PHRASES[voice.lang].accountDeposit(amount, token, name, voice.mode);
}

function feeSentences(registry: TokenRegistry, diff: BalanceDiff, voice: Voice): string[] {
  const sentences = [networkFeeSentence(registry, diff, voice)];
  if (diff.routingFee !== undefined) {
    const fee = amountPhrase(registry, diff.routingFee, 'leaving', voice);
    sentences.push(PHRASES[voice.lang].routingFee(fee, voice.mode));
  }
  if (diff.accountDeposit !== undefined) {
    sentences.push(depositSentence(registry, diff, diff.accountDeposit, voice));
  }
  return sentences;
}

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

/** The same preview as describeBalanceDiff, read from `registry`. */
export function describeBalanceDiffWith(
  registry: TokenRegistry,
  input: BalanceDiff,
  lang: Language,
  mode: PreviewMode,
): string {
  assertLanguage(lang);
  assertMode(mode);
  const diff = copyPlainData(input, 0);
  assertBalanceDiff(registry, diff);
  const voice: Voice = { lang, mode };
  const { fullStop } = PHRASES[lang];
  const sentences = [
    movementSentence(registry, diff, voice),
    ...feeSentences(registry, diff, voice),
  ];
  const text = sentences.map((sentence) => `${sentence}${fullStop}`).join(' ');
  const shortAddresses = mode === 'text' ? recipientShortAddresses(diff) : [];
  return assertNoAddressLike(text, { shortAddresses, names: recipientNames(diff) });
}

/**
 * Describes a simulated balance change in a few short sentences. Text states
 * exact amounts and names each recipient with a short address:
 * "You send 1,000.01 SOL (about ₹1,50,00,000) to Mummy (7xKX…gAsU). Network
 * fee: 0.000005 SOL (about ₹0.03)." Speech rounds to stay listenable, says
 * "at most" or "at least" whenever it rounds, and names the contact only.
 * The output guard checks each recipient's name with the contact-name rule,
 * the same rule validation applied, and everything else strictly.
 */
export function describeBalanceDiff(input: BalanceDiff, lang: Language, mode: PreviewMode): string {
  return describeBalanceDiffWith(DEFAULT_REGISTRY, input, lang, mode);
}
