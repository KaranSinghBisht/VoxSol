import { signBytes, type Address } from '@solana/kit';
import type { ReactNode } from 'react';
import { signLikePrivy } from '@/features/signing/test/checked-send';
import {
  noScreens,
  tellAll,
  useFromPrivy,
  useHearing,
  type LinkEvents,
  type LoginEvents,
  type PrivyScreens,
} from './privy-screens';

/** A way to sign in, as Privy lists it with the user. */
export type LinkedAccount = Readonly<Record<string, unknown>>;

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
  /** Whether they have an authenticator app set up too. They have none unless a test says so. */
  authenticator?: boolean;
  /** How they can sign in: with Google, unless a test says otherwise. */
  accounts?: readonly LinkedAccount[];
  /** False while Privy has not made their wallet. */
  hasWallet?: boolean;
  /** What else Privy goes through before each of these is done. It may refuse. */
  readonly before: Partial<Record<'signOut' | 'makeWallet' | 'showKey' | 'enrol', Before>>;
  /** What Privy finds has changed when the page asks it to look again. */
  onLook?: () => void;
}
type Before = () => Promise<void>;

/** Where a test file keeps the session its mocks of Privy read. */
export interface Held {
  privy: PrivySession | null;
  /** Privy itself: ready, unless a test says it still starts or could not. */
  starting?: 'waits' | 'failed';
  screens?: PrivyScreens;
}

function sessionIn(held: Held): PrivySession {
  if (held.privy === null) throw new Error('Nobody is signed in.');
  return held.privy;
}

function screensOf(held: Held): PrivyScreens {
  return (held.screens ??= noScreens());
}

export const GOOGLE: LinkedAccount = {
  type: 'google_oauth',
  email: 'asha@example.com',
  subject: 'asha',
  firstVerifiedAt: new Date('2026-12-01T09:00:00Z'),
};

const users = new WeakMap<PrivySession, { readonly as: string; readonly user: object }>();

/** The user as Privy lists them: how they sign in, one embedded Solana wallet, and what approves. */
function userOf(session: PrivySession): object {
  const { enrolled, authenticator = false, hasWallet = true, accounts = [GOOGLE] } = session;
  const as = JSON.stringify([enrolled, authenticator, hasWallet, accounts]);
  const known = users.get(session);
  if (known?.as === as) return known.user;
  const wallet = {
    type: 'wallet',
    walletClientType: 'privy',
    chainType: 'solana',
    address: session.wallet,
    walletIndex: 0,
    imported: false,
    userCanSign: true,
  };
  const linkedAccounts = hasWallet ? [...accounts, wallet] : accounts;
  const mfaMethods = [...(enrolled ? ['passkey'] : []), ...(authenticator ? ['totp'] : [])];
  const google = accounts.find(({ type }) => type === 'google_oauth');
  const user = { id: session.userId, linkedAccounts, mfaMethods, google };
  users.set(session, { as, user });
  return user;
}

const nothing = () => undefined;

/** For tests: someone signs in, or out with null, while the app is open. Run it in the page's `act`. */
export function signsIn(held: Held, session: PrivySession | null): void {
  held.privy = session;
  const { login } = screensOf(held);
  screensOf(held).open = false;
  tellAll();
  if (session !== null) for (const { onComplete } of [...login]) onComplete?.();
}

/** For tests: Privy has started, late. */
export function ready(held: Held): void {
  held.starting = undefined;
  tellAll();
}

/** For tests: Privy's sign-in ends without anyone signed in, with the code Privy gives. */
export function signInEnds(held: Held, code: string): void {
  for (const { onError } of [...screensOf(held).login]) onError?.(code);
}

/** For tests: Privy could not link another way in. Its screen is still open. */
export function linkFails(held: Held, linkMethod: string, code: string): void {
  for (const { onError } of [...screensOf(held).links]) onError?.(code, { linkMethod });
}

/** For tests: they linked another way in on Privy's screen. */
export function linked(held: Held, linkMethod: string, accounts: readonly LinkedAccount[]): void {
  sessionIn(held).accounts = accounts;
  for (const { onSuccess } of [...screensOf(held).links]) onSuccess?.({ linkMethod });
  closed(held);
}

/** For tests: Privy's screen goes, whoever closed it. */
export function closed(held: Held): void {
  screensOf(held).open = false;
  tellAll();
}

/** For tests: every screen of Privy's that opened over ours, in order. */
export function opened(held: Held): readonly string[] {
  return screensOf(held).opened;
}

function opens(held: Held, screen: string): void {
  screensOf(held).opened.push(screen);
  screensOf(held).open = true;
  tellAll();
}

type Privy = ReturnType<typeof stateOf>;

function stateOf(held: Held) {
  const user = held.privy === null ? null : userOf(held.privy);
  const logout = async () => {
    await held.privy?.before.signOut?.();
    signsIn(held, null);
  };
  // Privy's own window opens. Who signs in with it is up to the test (signsIn).
  const login = () => {
    // Privy does nothing for someone it still has signed in.
    if (held.privy === null) opens(held, 'sign in');
  };
  const ready = held.starting === undefined;
  const error = held.starting === 'failed' ? new Error('Privy could not start.') : null;
  return { ready, error, authenticated: ready && user !== null, user, logout, login };
}

/** Privy's answer, the same object until something in it changes, as React needs it. */
function privyOf(held: Held): () => Privy {
  let last: Privy | null = null;
  let starting: Held['starting'];
  return () => {
    const user = held.privy === null ? null : userOf(held.privy);
    if (last?.user !== user || starting !== held.starting) last = stateOf(held);
    starting = held.starting;
    return last;
  };
}

/** Privy's screens for signing in, for another way in and for a passkey. */
function privyScreens(held: Held, now: () => Privy) {
  const logins = () => screensOf(held).login;
  const linking = () => screensOf(held).links;
  const login = {
    login: () => {
      now().login();
    },
  };
  const link = (method: string) => () => {
    opens(held, `link ${method}`);
  };
  const links = { linkGoogle: link('google'), linkEmail: link('email'), linkPasskey: nothing };
  // Whoever opens this one here goes through with it.
  const showMfaEnrollmentModal = async () => {
    const session = sessionIn(held);
    await session.before.enrol?.();
    session.enrolled = true;
    tellAll();
  };
  const enrolment = { showMfaEnrollmentModal };
  return {
    useLogin: (events?: LoginEvents) => {
      useHearing(events, logins);
      return login;
    },
    useLinkAccount: (events?: LinkEvents) => {
      useHearing(events, linking);
      return links;
    },
    useMfaEnrollment: () => enrolment,
    useModalStatus: () => ({ isOpen: useFromPrivy(() => screensOf(held).open) }),
  };
}

/** For tests: `@privy-io/react-auth` as the app uses it, with one person signed in. */
export function privyReact(held: Held) {
  const now = privyOf(held);
  const usePrivy = () => useFromPrivy(now);
  const mfa = {
    promptMfa: async () => {
      const session = sessionIn(held);
      session.asked += 1;
      await session.passkey();
    },
    cancel: nothing,
  };
  const refreshUser = () => {
    held.privy?.onLook?.();
    tellAll();
    return Promise.resolve(now().user);
  };
  return {
    ...privyScreens(held, now),
    PrivyProvider: ({ children }: { readonly children: ReactNode }) => children,
    getAccessToken: () => Promise.resolve(held.privy?.accessToken ?? null),
    getIdentityToken: () => Promise.resolve(held.privy?.identityToken ?? null),
    usePrivy,
    useMfa: () => mfa,
    useUser: () => ({ user: usePrivy().user, refreshUser }),
  };
}

/** For tests: `@privy-io/react-auth/ui`, whose change-email screen opens like the rest. */
export function privyUi(held: Held) {
  const update = () => {
    opens(held, 'change email');
  };
  return { useUpdateEmail: () => ({ update }) };
}

/** For tests: `@privy-io/react-auth/solana`, whose wallet signs with the person's own key. */
export function privySolana(held: Held) {
  const wallets = () => {
    if (held.privy === null || held.privy.hasWallet === false) return [];
    return [{ address: held.privy.wallet, standardWallet: { features: { 'privy:': {} } } }];
  };
  const createWallet = async () => {
    const session = sessionIn(held);
    await session.before.makeWallet?.();
    session.hasWallet = true;
    tellAll();
  };
  const exportWallet = async ({ address }: { readonly address: string }) => {
    opens(held, `private key of ${address}`);
    await sessionIn(held).before.showKey?.();
    closed(held);
  };
  return {
    useWallets: () => ({ ready: true, wallets: wallets() }),
    useCreateWallet: () => ({ createWallet }),
    useExportWallet: () => ({ exportWallet }),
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
