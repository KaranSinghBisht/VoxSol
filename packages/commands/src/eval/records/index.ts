import type { EvalRecord } from '../types';
import { DEV_MEANING } from './dev-meaning';
import { DEV_PEOPLE } from './dev-people';
import { DEV_REFUSALS } from './dev-refusals';
import { DEV_SEND } from './dev-send';
import { DEV_TRADE } from './dev-trade';
import { HOLDOUT } from './holdout';
import { HOLDOUT_MEANING } from './holdout-meaning';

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
