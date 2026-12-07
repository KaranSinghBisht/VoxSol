import type { Address } from '@solana/kit';
import type { FirstUseStatement } from '@voxsol/solana/message';
import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { MessageSignature, Signed } from '@/features/signing/sign-steps';
import { base58Of } from '@/features/signing/wire-fields';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  type OnboardingError,
  type OnboardingRequest,
} from './contract';
import type { FirstUseEvent, SaveProblem } from './first-use-flow';

/** The server's answer to the statement: stored, or why not. */
export type SaveAnswer = 'saved' | SaveProblem;

/** What each of POST /api/onboarding's fixed error codes means on screen. */
export function saveProblemOf(error: OnboardingError): SaveProblem {
  switch (error) {
    case 'outdated_version':
      return 'outdated';
    case 'stale_signature':
      return 'clock';
    case 'rate_limited':
      return 'slow_down';
    case 'unavailable':
    case 'unauthorized':
      return 'unavailable';
    case 'invalid_request':
    case 'wrong_user':
    case 'wrong_wallet':
    case 'signature_invalid':
      return 'rejected';
  }
}

export interface FirstUseDeps {
  /** useSigner's signMessage: the MFA prompt, the signature, its check. */
  readonly sign: (statement: FirstUseStatement) => Promise<Signed<MessageSignature>>;
  /** POST /api/onboarding. */
  readonly save: (request: OnboardingRequest) => Promise<ApiOutcome<SaveAnswer>>;
  readonly now: () => Date;
  readonly dispatch: (event: FirstUseEvent) => void;
}

export interface Signatory {
  /** From the Privy session in this browser. */
  readonly wallet: Address;
  readonly userId: string;
}

/** The statement for today's documents, signed now. */
export function firstUseStatement(who: Signatory, now: Date): FirstUseStatement {
  return {
    kind: 'first_use',
    wallet: who.wallet,
    userId: who.userId,
    termsVersion: CURRENT_TERMS_VERSION,
    privacyVersion: CURRENT_PRIVACY_VERSION,
    signedAt: now.toISOString(),
  };
}

function saveFailure(outcome: ApiOutcome<SaveAnswer>): SaveProblem {
  if (outcome.kind === 'ok') return outcome.value === 'saved' ? 'unavailable' : outcome.value;
  return outcome.kind === 'unavailable' && outcome.rateLimited ? 'slow_down' : 'unavailable';
}

/**
 * Signs the first-use statement and saves it. Call it straight from the tap
 * on "Confirm with your passkey": signing starts before anything is awaited,
 * so the passkey prompt opens inside that tap.
 */
export async function runFirstUse(deps: FirstUseDeps, who: Signatory): Promise<void> {
  const statement = firstUseStatement(who, deps.now());
  const signed = await deps.sign(statement);
  if (!signed.ok) {
    deps.dispatch({ type: 'sign_failed', failure: signed.failure });
    return;
  }
  deps.dispatch({ type: 'signed' });
  const outcome = await deps.save({
    wallet: statement.wallet,
    userId: statement.userId,
    termsVersion: statement.termsVersion,
    privacyVersion: statement.privacyVersion,
    signedAt: statement.signedAt,
    signature: base58Of(signed.value.signature),
  });
  if (outcome.kind === 'ok' && outcome.value === 'saved') deps.dispatch({ type: 'saved' });
  else deps.dispatch({ type: 'save_failed', problem: saveFailure(outcome) });
}
