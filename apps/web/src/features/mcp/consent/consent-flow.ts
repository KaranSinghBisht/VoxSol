import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { ConsentScreen, DecisionAnswer, OpenAnswer } from './consent-api';

/**
 * The consent page once the user is signed in, as a state machine the
 * tests drive without React:
 * - loading: the server is checking the request again and storing it;
 * - screen: the details, waiting for an explicit tap (nothing is decided
 *   by default, on a timer or on load). Propose starts ticked only when
 *   it was offered, and the user can clear that tick;
 * - deciding: the tap was sent;
 * - leaving: the browser is going back to the client, with `url`;
 * - unknown: the stored request expired or was decided meanwhile;
 * - invalid: the request didn't pass the server's checks (a damaged or
 *   forged link);
 * - too_many: the user already has 5 requests waiting;
 * - onboarding: the user has to finish setting up VoxSol first;
 * - deleting: the user has asked to delete this account;
 * - failed: no usable answer; a retry opens the request again.
 */
export type ConsentState =
  | {
      readonly phase:
        'loading' | 'unknown' | 'invalid' | 'too_many' | 'onboarding' | 'deleting' | 'failed';
    }
  | {
      readonly phase: 'screen';
      readonly screen: ConsentScreen;
      readonly handle: string;
      readonly alsoAsk: boolean;
    }
  | {
      readonly phase: 'deciding';
      readonly screen: ConsentScreen;
      readonly handle: string;
      readonly approve: boolean;
      readonly alsoAsk: boolean;
    }
  | {
      readonly phase: 'leaving';
      readonly screen: ConsentScreen;
      readonly handle: string;
      readonly approve: boolean;
      readonly alsoAsk: boolean;
      readonly url: string;
    };

export type ConsentEvent =
  | { readonly type: 'opened'; readonly outcome: ApiOutcome<OpenAnswer> }
  | { readonly type: 'setAsk'; readonly alsoAsk: boolean }
  | { readonly type: 'decide'; readonly approve: boolean }
  | { readonly type: 'decided'; readonly outcome: ApiOutcome<DecisionAnswer> }
  | { readonly type: 'retry' };

type ScopeName = ConsentScreen['offered'][number];

/**
 * What an approval grants. Propose is included only when it was offered and
 * the user left it ticked. Read is always included. The server still checks
 * this list against the offer it stored.
 */
export function grantedScopes(offered: readonly ScopeName[], alsoAsk: boolean): ScopeName[] {
  return alsoAsk && offered.includes('propose') ? ['read', 'propose'] : ['read'];
}

export const START: ConsentState = { phase: 'loading' };

function afterOpening(outcome: ApiOutcome<OpenAnswer>): ConsentState {
  if (outcome.kind !== 'ok') return { phase: 'failed' };
  const answer = outcome.value;
  if (answer.kind === 'screen') {
    return {
      phase: 'screen',
      screen: answer.screen,
      handle: answer.handle,
      alsoAsk: answer.screen.offered.includes('propose'),
    };
  }
  return { phase: answer.kind };
}

function afterDecision(state: ConsentState, outcome: ApiOutcome<DecisionAnswer>): ConsentState {
  if (state.phase !== 'deciding') return state;
  if (outcome.kind !== 'ok') return { phase: 'failed' };
  if (outcome.value.kind === 'deleting') return { phase: 'deleting' };
  if (outcome.value.kind === 'unknown') return { phase: 'unknown' };
  return { ...state, phase: 'leaving', url: outcome.value.url };
}

/** The next state. A tap counts only on the screen, and only once. */
export function consentStep(state: ConsentState, event: ConsentEvent): ConsentState {
  switch (event.type) {
    case 'opened':
      return state.phase === 'loading' ? afterOpening(event.outcome) : state;
    case 'setAsk':
      if (state.phase !== 'screen' || !state.screen.offered.includes('propose')) return state;
      return { ...state, alsoAsk: event.alsoAsk };
    case 'decide':
      return state.phase === 'screen'
        ? { ...state, phase: 'deciding', approve: event.approve }
        : state;
    case 'decided':
      return afterDecision(state, event.outcome);
    case 'retry':
      return state.phase === 'failed' ? START : state;
  }
}
