import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { ConsentScreen, DecisionAnswer, DetailsAnswer } from './consent-api';

/**
 * The consent page once the user is signed in, as a state machine the
 * tests drive without React:
 * - loading: reading the request;
 * - screen: the details, waiting for an explicit tap (nothing is decided
 *   by default, on a timer or on load);
 * - deciding: the tap was sent;
 * - leaving: the browser is going back to the client, with `url`;
 * - unknown: expired, decided, someone else's, or never existed;
 * - onboarding: the user has to finish setting up VoxSol first;
 * - failed: no usable answer; a retry reads the request again.
 */
export type ConsentState =
  | { readonly phase: 'loading' | 'unknown' | 'onboarding' | 'failed' }
  | { readonly phase: 'screen'; readonly screen: ConsentScreen }
  | { readonly phase: 'deciding'; readonly screen: ConsentScreen; readonly approve: boolean }
  | {
      readonly phase: 'leaving';
      readonly screen: ConsentScreen;
      readonly approve: boolean;
      readonly url: string;
    };

export type ConsentEvent =
  | { readonly type: 'details'; readonly outcome: ApiOutcome<DetailsAnswer> }
  | { readonly type: 'decide'; readonly approve: boolean }
  | { readonly type: 'decided'; readonly outcome: ApiOutcome<DecisionAnswer> }
  | { readonly type: 'retry' };

export const START: ConsentState = { phase: 'loading' };

function afterDetails(outcome: ApiOutcome<DetailsAnswer>): ConsentState {
  if (outcome.kind !== 'ok') return { phase: 'failed' };
  const answer = outcome.value;
  if (answer.kind === 'screen') return { phase: 'screen', screen: answer.screen };
  return { phase: answer.kind };
}

function afterDecision(state: ConsentState, outcome: ApiOutcome<DecisionAnswer>): ConsentState {
  if (state.phase !== 'deciding') return state;
  if (outcome.kind !== 'ok') return { phase: 'failed' };
  if (outcome.value.kind === 'unknown') return { phase: 'unknown' };
  return { ...state, phase: 'leaving', url: outcome.value.url };
}

/** The next state. A tap counts only on the screen, and only once. */
export function consentStep(state: ConsentState, event: ConsentEvent): ConsentState {
  switch (event.type) {
    case 'details':
      return state.phase === 'loading' ? afterDetails(event.outcome) : state;
    case 'decide':
      return state.phase === 'screen'
        ? { phase: 'deciding', screen: state.screen, approve: event.approve }
        : state;
    case 'decided':
      return afterDecision(state, event.outcome);
    case 'retry':
      return state.phase === 'failed' ? START : state;
  }
}
