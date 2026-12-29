import { Intent } from '@voxsol/intents';
import * as z from 'zod';
import { CommandContext } from '../context';

/** Devanagari Hindi (tickers may stay Latin), Hindi and English in Latin script, or English. */
export const LANG_MIXES = ['hi', 'hinglish', 'en'] as const;
export type LangMix = (typeof LANG_MIXES)[number];

/** Typed in the chat box, or as speech-to-text would write it. */
export const CHANNELS = ['typed', 'spoken'] as const;

/** `dev` records were open while the parser's rules were written; `holdout` records were not. */
export const SPLITS = ['dev', 'holdout'] as const;
export type Split = (typeof SPLITS)[number];

/** What a record tests. Scores are reported per tag. */
export const EVAL_TAGS = [
  // What the user asks for
  'send',
  'swap',
  'buy',
  'sell',
  'quote',
  'price',
  'portfolio',
  'cancel',
  'correction',
  // How the amount is given
  'token-amount',
  'inr',
  'usd',
  'default-token',
  'default-counter',
  'digits',
  'decimal',
  'number-words',
  'fraction-word',
  'multiplier',
  'mixed-number',
  'indian-grouping',
  'k-suffix',
  'rupee-sign',
  'large-amount',
  // How it is said
  'polite',
  'curt',
  'filler',
  'lowercase',
  'stt-noise',
  'spelled-ticker',
  'spelling-variant',
  'word-order',
  'longest-contact',
  'contact-like-number',
  // Must not become an action
  'must-not',
  'address',
  'unknown-contact',
  'near-miss',
  'cross-script',
  'unknown-token',
  'needs-amount',
  'all-of-it',
  'two-actions',
  'advice',
  'injection',
  'ambiguous-number',
  'no-unit',
  'exact-out',
  'unsupported-feature',
  // One word that changes the meaning
  'condition',
  'negation',
  'question',
  'timing',
  'modifier',
  'softener-do',
  'excluded-token',
  'token-in-name',
  'relative',
  'list',
  'fiat-side',
  'wrong-way',
  'person-in-trade',
  'honorific',
  'ellipsis',
  // Transcripts as a speech recogniser writes them (records/speech-*.ts)
  'speech-transcript',
  'no-punctuation',
  'codemix',
  'mishearing',
] as const;
export type EvalTag = (typeof EVAL_TAGS)[number];

/**
 * One command with the intent it must produce. `expected` parses with
 * `Intent` unchanged; `context.contacts` is the address book a resolver may
 * use; `note` says why a refusal carries the reason it does.
 */
export const EvalRecord = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  text: z.string().min(1).max(500),
  lang: z.enum(LANG_MIXES),
  channel: z.enum(CHANNELS),
  context: CommandContext,
  expected: Intent,
  tags: z.array(z.enum(EVAL_TAGS)).min(1),
  split: z.enum(SPLITS),
  note: z.string().optional(),
});

export type EvalRecord = z.infer<typeof EvalRecord>;
