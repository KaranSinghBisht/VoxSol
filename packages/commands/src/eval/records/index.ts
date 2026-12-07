import type { EvalRecord } from '../types';
import { DEV_REFUSALS } from './dev-refusals';
import { DEV_SEND } from './dev-send';
import { DEV_TRADE } from './dev-trade';
import { HOLDOUT } from './holdout';

/** The 100 commands of the voice and chat eval: 75 dev records, then the 25 held out. */
export const EVAL_RECORDS: readonly EvalRecord[] = Object.freeze([
  ...DEV_SEND,
  ...DEV_TRADE,
  ...DEV_REFUSALS,
  ...HOLDOUT,
]);
