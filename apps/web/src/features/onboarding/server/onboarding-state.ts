import 'server-only';
import type { User } from '@voxsol/db';
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION, type OnboardingState } from '../contract';

/**
 * Whether a user has completed first use: the server has bound their wallet
 * and stored their 18+ confirmation and their acceptance of today's Terms
 * and privacy notice (the versions the browser shows, from the same
 * contract file). A new version of either document makes every user
 * `required` again, until they sign the statement for it.
 *
 * Every route that needs first use checks this on the stored row (the route
 * kit's `onboarding: 'required'`), never trusting the browser's screen.
 */
export function onboardingStateOf(user: User): OnboardingState {
  const done =
    user.walletAddress !== null &&
    user.adultConfirmedAt !== null &&
    user.termsVersion === CURRENT_TERMS_VERSION &&
    user.privacyVersion === CURRENT_PRIVACY_VERSION;
  return done ? 'done' : 'required';
}
