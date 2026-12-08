import type { EvalRecord } from '../types';
import { DEV_MEANING } from './dev-meaning';
import { DEV_PEOPLE } from './dev-people';
import { DEV_REFUSALS } from './dev-refusals';
import { DEV_SEND } from './dev-send';
import { DEV_TRADE } from './dev-trade';
import { HOLDOUT } from './holdout';
import { HOLDOUT_MEANING } from './holdout-meaning';
import { SPEECH_REFUSED } from './speech-refused';
import { SPEECH_UNDERSTOOD } from './speech-understood';

/**
 * The commands of the voice and chat eval: 115 dev records, then 45 held
 * out. The first 100 (75 dev, 25 held out) were written with the first
 * parser; the 60 after them on 7 Dec, after an outside review.
 */
export const EVAL_RECORDS: readonly EvalRecord[] = Object.freeze([
  ...DEV_SEND,
  ...DEV_TRADE,
  ...DEV_REFUSALS,
  ...DEV_MEANING,
  ...DEV_PEOPLE,
  ...HOLDOUT,
  ...HOLDOUT_MEANING,
]);

/**
 * Transcripts as a speech recogniser writes them, scored on their own so
 * the 160 above keep their pinned scores: 41 that carry a command (the
 * last 4 missed by the parser) and 27 that must be refused.
 */
export const SPEECH_RECORDS: readonly EvalRecord[] = Object.freeze([
  ...SPEECH_UNDERSTOOD,
  ...SPEECH_REFUSED,
]);
