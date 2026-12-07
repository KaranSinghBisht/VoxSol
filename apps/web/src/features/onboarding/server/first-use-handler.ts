import 'server-only';
import { acceptPrivacyNotice, acceptTerms, confirmAdult, setUserWallet, type Db } from '@voxsol/db';
import type { ScreeningVerdict } from '@/features/screening/screen';
import { answerOk, refuse, type RouteAnswer } from '@/server/route-answers';
import { screeningAuditFields, type ScreenAddresses } from '@/server/route-screening';
import { isRecentlySigned, isSignedBy } from '@/server/signed-message';
import { writeRoute, type UserCall, type UserRoute } from '@/server/user-route';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  firstUseStatementOf,
  ONBOARDING_ERRORS,
  OnboardingRequest,
} from '../contract';
import { onboardingStateOf } from './onboarding-state';

/**
 * The contract's codes, and `address_blocked` (422) for a wallet the
 * sanctions list names: the onboarding contract has no code for it yet
 * (README.md, "Contract questions"), so the browser shows it as
 * unavailable, and nothing goes further.
 */
export const FIRST_USE_ERRORS = { ...ONBOARDING_ERRORS, address_blocked: 422 } as const;
export type FirstUseError = keyof typeof FIRST_USE_ERRORS;

export interface FirstUseDeps {
  readonly screen: ScreenAddresses;
}

/** POST /api/onboarding: stores the signed first-use statement (README.md). */
export function firstUseRoute(deps: FirstUseDeps): UserRoute {
  return writeRoute({
    name: 'onboarding.first_use',
    routePath: '/api/onboarding/route',
    errors: FIRST_USE_ERRORS,
    onboarding: 'not_required',
    input: OnboardingRequest,
    // A wallet is set once per user and held by one user. Another user's
    // wallet is refused in the same words as a wrong one: never whose it is.
    dbErrors: { wallet_mismatch: 'wrong_wallet', wallet_taken: 'wrong_wallet' },
    handle: (call) => confirmFirstUse(call, deps),
  });
}

/**
 * Checks the statement, screens the wallet, stores the facts it states and
 * records an audit fact. The same valid statement twice is `done` both
 * times: the second stores nothing new.
 */
export async function confirmFirstUse(
  call: UserCall<OnboardingRequest>,
  deps: FirstUseDeps,
): Promise<RouteAnswer<FirstUseError>> {
  const problem = await statementProblem(call);
  if (problem !== null) return refuse(problem);
  const verdict = await deps.screen([call.input.wallet]);
  if (verdict.outcome === 'listed') {
    auditFirstUse(call, verdict, 'refused');
    return refuse('address_blocked');
  }
  const repeat = onboardingStateOf(call.user) === 'done';
  if (!repeat) await storeFirstUse(call.db, call.user.id, call.input);
  auditFirstUse(call, verdict, repeat ? 'repeat' : 'stored');
  return answerOk({ onboarding: 'done' });
}

/**
 * The checks before anything is stored, in order: the statement is for this
 * session's user, for today's documents, signed recently, by the wallet
 * already bound to the user if there is one, and the signature verifies
 * over the bytes rebuilt from the fields. The wallet is the posted one: the
 * signature proves its key signed, and README.md says what that leaves open.
 */
async function statementProblem({
  user,
  input,
  now,
}: UserCall<OnboardingRequest>): Promise<FirstUseError | null> {
  if (input.userId !== user.privyUserId) return 'wrong_user';
  if (input.termsVersion !== CURRENT_TERMS_VERSION) return 'outdated_version';
  if (input.privacyVersion !== CURRENT_PRIVACY_VERSION) return 'outdated_version';
  if (!isRecentlySigned(input.signedAt, now())) return 'stale_signature';
  if (user.walletAddress !== null && user.walletAddress !== input.wallet) return 'wrong_wallet';
  const signed = await isSignedBy(firstUseStatementOf(input), input.signature, input.wallet);
  return signed ? null : 'signature_invalid';
}

/**
 * The wallet first (set once: a different one, or one another user holds,
 * throws and nothing else is written), then the three facts. Each write is
 * its own statement: should one fail, the user is still `required` and the
 * same statement sent again completes it.
 */
async function storeFirstUse(db: Db, userId: string, input: OnboardingRequest): Promise<void> {
  await setUserWallet(db, userId, input.wallet);
  await confirmAdult(db, userId);
  await acceptTerms(db, userId, input.termsVersion);
  await acceptPrivacyNotice(db, userId, input.privacyVersion);
}

/** What the user signed (never the wallet or the signature) and how screening answered. */
function auditFirstUse(
  call: UserCall<OnboardingRequest>,
  verdict: ScreeningVerdict,
  decision: 'stored' | 'repeat' | 'refused',
): void {
  const { termsVersion, privacyVersion, signedAt } = call.input;
  call.audit({
    event: 'first_use',
    fields: { decision, termsVersion, privacyVersion, signedAt, ...screeningAuditFields(verdict) },
  });
}
