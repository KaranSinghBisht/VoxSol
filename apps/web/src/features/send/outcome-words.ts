import type { SendState } from './send-state';

/** The sentence (a key under "Send") for how a signed send ended. */
export type OutcomeKey =
  | 'sent'
  | 'sentServer'
  | 'failed.transaction_failed'
  | 'failed.expired_unlanded'
  | 'failedServer'
  | 'unconfirmed'
  | 'unconfirmedServer';

type Outcome = Extract<SendState, { phase: 'sent' | 'failed' | 'unconfirmed' }>;

/**
 * Which sentence an outcome gets. A signature this browser made is read as
 * verified: sent, failed (with or without the fee), or too long ago to
 * tell. One only the server names is never worded as verified: the screen
 * says the server reports it, that this device didn't sign it, and where
 * to check.
 */
export function outcomeKey(state: Outcome): OutcomeKey {
  const own = state.target.ownSignature;
  switch (state.phase) {
    case 'sent':
      return own ? 'sent' : 'sentServer';
    case 'failed':
      return own ? `failed.${state.failure}` : 'failedServer';
    case 'unconfirmed':
      return own ? 'unconfirmed' : 'unconfirmedServer';
  }
}
