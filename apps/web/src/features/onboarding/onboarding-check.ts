import { ok, SIGNED_OUT, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import { MeResponse, type OnboardingState } from './contract';

/** What /api/me says about first use; `absent` from a server that doesn't support it yet. */
export type OnboardingAnswer = OnboardingState | 'absent';

/**
 * Reads a GET /api/me body for the user this page thinks is signed in. As
 * the session check does (features/auth/me-response.ts), another user's ID
 * means this page's session is over, and a body /api/me never sends is
 * unavailable.
 */
export function readOnboarding(body: unknown, userId: string): ApiOutcome<OnboardingAnswer> {
  const parsed = MeResponse.safeParse(body);
  if (!parsed.success) return unavailable();
  if (parsed.data.userId !== userId) return SIGNED_OUT;
  return ok(parsed.data.onboarding ?? 'absent');
}

export interface GateInput {
  /** Null until /api/me has answered, or when it couldn't. */
  readonly answer: OnboardingAnswer | null;
  /** Whether the user has an embedded wallet to sign with yet. */
  readonly hasWallet: boolean;
  /** Whether VoxSol's server has refused this session. */
  readonly sessionRefused: boolean;
}

/**
 * Whether the first-use screen replaces the signed-in view. Only a definite
 * `required` shows it: with no answer, `absent` or `done` the view is as it
 * was, and the server still refuses what needs first use. It waits for the
 * wallet (the statement names it) and steps aside for a refused session, so
 * the session panel can offer "Sign in again".
 */
export function showsFirstUse({ answer, hasWallet, sessionRefused }: GateInput): boolean {
  return answer === 'required' && hasWallet && !sessionRefused;
}
