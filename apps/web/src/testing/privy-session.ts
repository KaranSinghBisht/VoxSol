import type { Address } from '@solana/kit';
import type { ReactNode } from 'react';
import { signLikePrivy } from '@/features/signing/test/checked-send';
import { signBytes } from '@solana/kit';

/** One person signed in through Privy in this browser, with a wallet and a passkey. */
export interface PrivySession {
  readonly userId: string;
  readonly wallet: Address;
  readonly keys: CryptoKeyPair;
  /** VoxSol's server checks this one. */
  readonly accessToken: string;
  readonly identityToken: string;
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

const users = new WeakMap<PrivySession, object>();

/** The user as Privy lists them: one embedded Solana wallet, and a passkey enrolled for signing. */
function userOf(session: PrivySession): object {
  const known = users.get(session);
  if (known !== undefined) return known;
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
  const user = { id: session.userId, linkedAccounts, mfaMethods: ['passkey'], google: email };
  users.set(session, user);
  return user;
}

const nothing = () => undefined;
const notYet = () => Promise.reject(new Error('This test does not do that.'));

/** For tests: `@privy-io/react-auth` as the app uses it, with one person signed in. */
export function privyReact(held: Held) {
  const privy = {
    ready: true,
    authenticated: true,
    logout: notYet,
    get user() {
      return userOf(sessionIn(held));
    },
  };
  const mfa = {
    promptMfa: async () => {
      const session = sessionIn(held);
      session.asked += 1;
      await session.passkey();
    },
    cancel: nothing,
  };
  const login = { login: nothing };
  const enrolment = { showMfaEnrollmentModal: nothing };
  const links = { linkGoogle: nothing, linkEmail: nothing, linkPasskey: nothing };
  const modal = { isOpen: false };
  const refresh = { refreshUser: () => Promise.resolve(privy.user) };
  return {
    PrivyProvider: ({ children }: { readonly children: ReactNode }) => children,
    getAccessToken: () => Promise.resolve(sessionIn(held).accessToken),
    getIdentityToken: () => Promise.resolve(sessionIn(held).identityToken),
    usePrivy: () => privy,
    useMfa: () => mfa,
    useLogin: () => login,
    useMfaEnrollment: () => enrolment,
    useLinkAccount: () => links,
    useModalStatus: () => modal,
    useUser: () => ({ user: privy.user, ...refresh }),
  };
}

/** For tests: `@privy-io/react-auth/solana`, whose wallet signs with the person's own key. */
export function privySolana(held: Held) {
  const wallets = () => {
    const { wallet } = sessionIn(held);
    return [{ address: wallet, standardWallet: { features: { 'privy:': {} } } }];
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
