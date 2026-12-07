import 'server-only';
import { DbError, recordFirstUse, type Queryable } from '@voxsol/db';
import type { IdentityResult } from '@/features/auth/server/identity-token';
import type { ScreeningVerdict } from '@/features/screening/screen';
import { answerOk, refuse } from '@/server/route-answers';
import { screeningAuditFields } from '@/server/route-screening';
import { isRecentlySigned, isSignedBy } from '@/server/signed-message';
import { writeRoute, type HandlerAnswer, type UserCall, type UserRoute } from '@/server/user-route';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  firstUseStatementOf,
  ONBOARDING_ERRORS,
  OnboardingRequest,
  type OnboardingError,
} from '../contract';
import { onboardingStateOf } from './onboarding-state';

export interface FirstUseDeps {
  /** Verifies a Privy identity token (features/auth/server/identity-token.ts). */
  readonly verifyIdentity: (token: string) => Promise<IdentityResult>;
}

type Call = UserCall<OnboardingRequest, undefined, OnboardingError>;
type Answer = HandlerAnswer<OnboardingError>;

/** An identity token lists every linked account: room above the kit's 4 KiB. */
const MAX_FIRST_USE_BODY_BYTES = 16_384;

const DONE = answerOk<OnboardingError>({ onboarding: 'done' });

/** POST /api/onboarding: stores the signed first-use statement (README.md). */
export function firstUseRoute(deps: FirstUseDeps): UserRoute {
  return writeRoute({
    name: 'onboarding.first_use',
    routePath: '/api/onboarding/route',
    errors: ONBOARDING_ERRORS,
    onboarding: 'not_required',
    input: OnboardingRequest,
    maxBodyBytes: MAX_FIRST_USE_BODY_BYTES,
    // Listed is refused; "cannot say" lets first use through: nothing moves
    // yet, and every money route screens again under clear_only.
    screening: 'refuse_listed',
    // A repeat is harmless (done again), and the signature is stored once.
    idempotency: 'none',
    // A wallet is set once per user and held by one user. Another user's
    // wallet is refused in the same words as a wrong one: never whose it is.
    dbErrors: { wallet_mismatch: 'wrong_wallet', wallet_taken: 'wrong_wallet' },
    handle: (call) => confirmFirstUse(call, deps),
  });
}

/**
 * Checks the statement and the wallet's identity, screens the wallet, then
 * stores the facts, the signed statement and an audit entry in one
 * transaction. The same valid statement twice is `done` both times.
 */
export async function confirmFirstUse(call: Call, deps: FirstUseDeps): Promise<Answer> {
  const problem = await statementProblem(call, deps);
  if (problem !== null) return refuse(problem);
  const screened = await call.screen([call.input.wallet]);
  if (!screened.ok) {
    // The refusal is recorded too: a listed wallet tried to start.
    await call.transaction(async (tx) => {
      await auditFirstUse(call, tx, screened.verdict, 'refused');
      return answerOk({});
    });
    return refuse(screened.error);
  }
  if (onboardingStateOf(call.user) === 'done') return DONE;
  try {
    return await call.transaction(async (tx) => {
      await recordFirstUse(tx, call.user.id, statementOf(call.input));
      await auditFirstUse(call, tx, screened.verdict, 'stored');
      return DONE;
    });
  } catch (error) {
    // The same statement, sent twice at once: the other request stored it.
    if (error instanceof DbError && error.code === 'first_use_replayed') return DONE;
    throw error;
  }
}

/**
 * The checks before anything is stored, in order: the statement is for
 * this session's user, for today's documents, signed recently, for the
 * wallet already bound to the user if there is one; Privy's identity token
 * names this user and lists the wallet as their embedded Solana wallet; and
 * the signature verifies over the bytes rebuilt from the fields.
 */
async function statementProblem(call: Call, deps: FirstUseDeps): Promise<OnboardingError | null> {
  const { user, input, now } = call;
  if (input.userId !== user.privyUserId) return 'wrong_user';
  if (input.termsVersion !== CURRENT_TERMS_VERSION) return 'outdated_version';
  if (input.privacyVersion !== CURRENT_PRIVACY_VERSION) return 'outdated_version';
  if (!isRecentlySigned(input.signedAt, now())) return 'stale_signature';
  if (user.walletAddress !== null && user.walletAddress !== input.wallet) return 'wrong_wallet';
  const identity = await identityProblem(call, deps);
  if (identity !== null) return identity;
  const signed = await isSignedBy(firstUseStatementOf(input), input.signature, input.wallet);
  return signed ? null : 'signature_invalid';
}

/** Whether Privy says this wallet is this user's own embedded Solana wallet. */
async function identityProblem(call: Call, deps: FirstUseDeps): Promise<OnboardingError | null> {
  const identity = await deps.verifyIdentity(call.input.identityToken);
  if (!identity.ok && identity.reason === 'unavailable') {
    call.log('onboarding.identity_unavailable', { detail: identity.detail });
    return 'unavailable';
  }
  if (!identity.ok || identity.userId !== call.user.privyUserId) return 'identity_unverified';
  return identity.solanaWallets.includes(call.input.wallet) ? null : 'identity_unverified';
}

function statementOf(input: OnboardingRequest) {
  return {
    wallet: input.wallet,
    termsVersion: input.termsVersion,
    privacyVersion: input.privacyVersion,
    signedAt: new Date(input.signedAt),
    signature: input.signature,
  };
}

/** What the user signed and how screening answered, into the hash-chained audit log. */
async function auditFirstUse(
  call: Call,
  tx: Queryable,
  verdict: ScreeningVerdict,
  decision: 'stored' | 'refused',
): Promise<void> {
  const { wallet, termsVersion, privacyVersion, signedAt, signature } = call.input;
  await call.audit(tx, {
    kind: 'first_use',
    proposalId: null,
    data: {
      decision,
      wallet,
      termsVersion,
      privacyVersion,
      signedAt,
      signature,
      ...screeningAuditFields(verdict),
    },
  });
}
