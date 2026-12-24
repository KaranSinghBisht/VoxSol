import { signBytes, type Address } from '@solana/kit';
import { useSyncExternalStore, type ReactNode } from 'react';
import { signLikePrivy } from '@/features/signing/test/checked-send';

/** One person signed in through Privy in this browser, with a wallet and a passkey. */
export interface PrivySession {
  readonly userId: string;
  readonly wallet: Address;
  readonly keys: CryptoKeyPair;
  /** VoxSol's server checks this one. */
  readonly accessToken: string;
  readonly identityToken: string;
  /** Whether they have set up the passkey that signs. Read when the app opens. */
  enrolled: boolean;
  /** How many times the person has been asked for their passkey. */
  asked: number;
  /** What they do when asked. It is given at once unless a test says otherwise. */
  passkey: () => Promise<void>;
  /** Runs once the passkey is given, just before the wallet signs. */
  beforeSigning: (() => void) | null;
}

/** Where a test file keeps the session its mocks of Privy read. */
export interface Held {
  privy: PrivySession | null;
}

function sessionIn(held: Held): PrivySession {
  if (held.privy === null) throw new Error('Nobody is signed in.');
  return held.privy;
}

const users = new WeakMap<PrivySession, { readonly enrolled: boolean; readonly user: object }>();

/** The user as Privy lists them: one embedded Solana wallet, and the passkey enrolled for signing. */
function userOf(session: PrivySession): object {
  const { enrolled } = session;
  const known = users.get(session);
  if (known?.enrolled === enrolled) return known.user;
  const wallet = {
    type: 'wallet',
    walletClientType: 'privy',
    chainType: 'solana',
    address: session.wallet,
    walletIndex: 0,
    imported: false,
    userCanSign: true,
  };
  const email = { type: 'google_oauth', email: 'asha@example.com', subject: 'asha' };
  const linkedAccounts = [email, wallet];
  const mfaMethods = enrolled ? ['passkey'] : [];
  const user = { id: session.userId, linkedAccounts, mfaMethods, google: email };
  users.set(session, { enrolled, user });
  return user;
}

const nothing = () => undefined;
const notYet = () => Promise.reject(new Error('This test does not do that.'));

/** What hears of a change to who is signed in: every screen that asks Privy. */
const hearing = new Set<() => void>();

function subscribe(hear: () => void): () => void {
  hearing.add(hear);
  return () => {
    hearing.delete(hear);
  };
}

function tellAll(): void {
  for (const hear of [...hearing]) hear();
}

/** For tests: someone signs in, or out with null, while the app is open. Run it in the page's `act`. */
export function signsIn(held: Held, session: PrivySession | null): void {
  held.privy = session;
  tellAll();
}

type Privy = ReturnType<typeof stateOf>;

function stateOf(held: Held) {
  const user = held.privy === null ? null : userOf(held.privy);
  const logout = () => {
    signsIn(held, null);
    return Promise.resolve();
  };
  // Privy's own window opens. Who signs in with it is up to the test (signsIn).
  return { ready: true, authenticated: user !== null, user, logout, login: nothing };
}

/** Privy's answer, the same object until something in it changes, as React needs it. */
function privyOf(held: Held): () => Privy {
  let last = stateOf({ privy: null });
  return () => {
    const user = held.privy === null ? null : userOf(held.privy);
    if (last.user !== user) last = stateOf(held);
    return last;
  };
}

/** For tests: `@privy-io/react-auth` as the app uses it, with one person signed in. */
export function privyReact(held: Held) {
  const now = privyOf(held);
  const usePrivy = () => useSyncExternalStore(subscribe, now, now);
  const mfa = {
    promptMfa: async () => {
      const session = sessionIn(held);
      session.asked += 1;
      await session.passkey();
    },
    cancel: nothing,
  };
  const login = { login: nothing };
  // Privy's own screen: whoever opens it here goes through with it.
  const showMfaEnrollmentModal = () => {
    sessionIn(held).enrolled = true;
    tellAll();
    return Promise.resolve();
  };
  const enrolment = { showMfaEnrollmentModal };
  const links = { linkGoogle: nothing, linkEmail: nothing, linkPasskey: nothing };
  const modal = { isOpen: false };
  const refreshUser = () => Promise.resolve(now().user);
  return {
    PrivyProvider: ({ children }: { readonly children: ReactNode }) => children,
    getAccessToken: () => Promise.resolve(held.privy?.accessToken ?? null),
    getIdentityToken: () => Promise.resolve(held.privy?.identityToken ?? null),
    usePrivy,
    useMfa: () => mfa,
    useLogin: () => login,
    useMfaEnrollment: () => enrolment,
    useLinkAccount: () => links,
    useModalStatus: () => modal,
    useUser: () => ({ user: usePrivy().user, refreshUser }),
  };
}

/** For tests: `@privy-io/react-auth/solana`, whose wallet signs with the person's own key. */
export function privySolana(held: Held) {
  const wallets = () => {
    if (held.privy === null) return [];
    return [{ address: held.privy.wallet, standardWallet: { features: { 'privy:': {} } } }];
  };
  return {
    useWallets: () => ({ ready: true, wallets: wallets() }),
    useCreateWallet: () => ({ createWallet: notYet }),
    useExportWallet: () => ({ exportWallet: notYet }),
    useSignMessage: () => ({
      signMessage: async ({ message }: { readonly message: Uint8Array }) => {
        const { keys, beforeSigning } = sessionIn(held);
        beforeSigning?.();
        return { signature: Uint8Array.from(await signBytes(keys.privateKey, message)) };
      },
    }),
    useSignTransaction: () => ({
      signTransaction: async ({ transaction }: { readonly transaction: Uint8Array }) => {
        const { keys, wallet, beforeSigning } = sessionIn(held);
        beforeSigning?.();
        return { signedTransaction: await signLikePrivy(transaction, keys, wallet) };
      },
    }),
  };
}
