import { upsertUser, type Db } from '@voxsol/db';
import {
  embeddedSolana,
  post,
  routeDeps,
  type LinkedAccount,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import { NOW, screeningListing, signedAt } from '@/server/test/support/screening';
import { signedBy, type TestWallet } from '@/server/test/support/test-wallet';
import type { RouteDeps } from '@/server/user-route';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  type OnboardingRequest,
} from '../../contract';
import { firstUseRoute, type FirstUseDeps } from '../first-use-handler';

type Fields = Omit<OnboardingRequest, 'signature' | 'identityToken'>;

export interface StatementOptions {
  readonly fields?: Partial<Fields>;
  /** Signs instead of the wallet, to forge. */
  readonly signAs?: TestWallet;
  /** The identity token's linked accounts; the wallet as an embedded Solana wallet by default. */
  readonly accounts?: readonly LinkedAccount[];
  /** The identity token's subject; the session's user by default. */
  readonly identityOf?: string;
}

/**
 * The statement for today's documents, signed now by `signer`, with the
 * session's identity token listing `signer` as its embedded Solana wallet,
 * unless the options say otherwise.
 */
export async function statement(
  privy: TestPrivy,
  signer: TestWallet,
  sessionUser: string,
  options: StatementOptions = {},
): Promise<OnboardingRequest> {
  const fields: Fields = {
    wallet: signer.address,
    userId: sessionUser,
    termsVersion: CURRENT_TERMS_VERSION,
    privacyVersion: CURRENT_PRIVACY_VERSION,
    signedAt: signedAt(),
    ...options.fields,
  };
  const signature = await signedBy(options.signAs ?? signer, { kind: 'first_use', ...fields });
  const accounts = options.accounts ?? [embeddedSolana(signer.address)];
  const identityToken = await privy.identityTokenFor(options.identityOf ?? sessionUser, accounts);
  return { ...fields, signature, identityToken };
}

/** The first-use route over the test database, with stand-in screening and logs. */
export function firstUseSetup(
  privy: TestPrivy,
  db: Db,
  overrides: Partial<RouteDeps> = {},
  route: Partial<FirstUseDeps> = {},
) {
  const firstUse = firstUseRoute({ verifyIdentity: privy.identityVerifier(), ...route });
  const setup = routeDeps(privy, db, {
    now: () => NOW,
    screen: screeningListing([]),
    ...overrides,
  });
  const send = async (privyUserId: string, body: unknown) => {
    const token = await privy.tokenFor(privyUserId);
    return firstUse(post('/api/onboarding', body, { token }), setup.deps);
  };
  return { ...setup, send, firstUse };
}

/** The user's stored row and first-use statements. */
export async function stored(db: Db, privyUserId: string) {
  const user = await upsertUser(db, privyUserId);
  const statements = await db<{ wallet_address: string; signature: string }[]>`
    select wallet_address, signature from voxsol.first_use_statements where user_id = ${user.id}
  `;
  return { user, statements };
}
