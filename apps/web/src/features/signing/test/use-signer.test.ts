import { signBytes } from '@solana/kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runHook } from '@/testing/run-hook';
import { signatureSupport } from '../signature-support';
import { useSigner } from '../use-signer';
import { checkedSend, signLikePrivy, throwawayWallet } from './checked-send';
import { contactFor, FRIEND, type Wallet } from './signers';

type Sign = (input: Record<string, unknown>) => Promise<unknown>;
/** What Privy's hooks give the app, each piece set by the test. */
interface Privy {
  user: unknown;
  ready: boolean;
  wallets: unknown[];
  asked: { readonly what: string; readonly input?: Record<string, unknown> }[];
  signMessage: Sign;
  signTransaction: Sign;
}
const privy = vi.hoisted((): Privy => ({
  user: null,
  ready: true,
  wallets: [],
  asked: [],
  signMessage: vi.fn(),
  signTransaction: vi.fn(),
}));

vi.mock('@privy-io/react-auth', () => ({
  usePrivy: () => ({ user: privy.user }),
  useMfa: () => ({
    promptMfa: () => {
      privy.asked.push({ what: 'passkey' });
      return Promise.resolve();
    },
    cancel: () => undefined,
  }),
}));
vi.mock('@privy-io/react-auth/solana', () => ({
  useWallets: () => ({ ready: privy.ready, wallets: privy.wallets }),
  useSignMessage: () => ({
    signMessage: (input: Record<string, unknown>) => {
      privy.asked.push({ what: 'message', input });
      return privy.signMessage(input);
    },
  }),
  useSignTransaction: () => ({
    signTransaction: (input: Record<string, unknown>) => {
      privy.asked.push({ what: 'transaction', input });
      return privy.signTransaction(input);
    },
  }),
}));
vi.mock('../signature-support', () => ({ signatureSupport: vi.fn() }));

/** The account Privy made for this person, as their session lists it. */
function account(address: string, over: Record<string, unknown> = {}) {
  const embedded = { type: 'wallet', walletClientType: 'privy', chainType: 'solana' };
  return { ...embedded, userCanSign: true, imported: false, walletIndex: 0, address, ...over };
}

/** A wallet this browser is connected to: Privy's own, or an extension's. */
function connected(address: string, own = true) {
  return { address, standardWallet: { features: own ? { 'privy:': {} } : { 'solana:': {} } } };
}

function signIn(
  wallet: Wallet,
  over: { readonly mfa?: string[]; readonly wallets?: unknown[] } = {},
) {
  privy.user = {
    linkedAccounts: [account(wallet.address)],
    mfaMethods: over.mfa ?? ['passkey'],
  };
  privy.wallets = over.wallets ?? [connected(wallet.address)];
  privy.signMessage = async ({ message }) => ({
    signature: Uint8Array.from(await signBytes(wallet.keys.privateKey, message as Uint8Array)),
  });
  privy.signTransaction = async ({ transaction }) => ({
    signedTransaction: await signLikePrivy(transaction as Uint8Array, wallet.keys, wallet.address),
  });
}

beforeEach(() => {
  Object.assign(privy, { user: null, ready: true, wallets: [], asked: [] });
  vi.mocked(signatureSupport).mockResolvedValue(true);
});

const statusNow = async () => (await runHook(useSigner, undefined)).now().status;

describe('useSigner: when it can sign', () => {
  it('is ready with the session’s own wallet, a passkey, and a browser that can verify', async () => {
    const wallet = await throwawayWallet();
    signIn(wallet);
    const hook = await runHook(useSigner, undefined);
    expect(hook.all[0]?.status).toBe('checking');
    expect(hook.now()).toMatchObject({ status: 'ready', wallet: wallet.address });
  });

  it('is not ready in a browser that cannot verify a signature, whatever else is there', async () => {
    signIn(await throwawayWallet());
    vi.mocked(signatureSupport).mockResolvedValue(false);
    expect(await statusNow()).toBe('unsupported');
  });

  it('is no-mfa without a passkey or an authenticator app', async () => {
    const wallet = await throwawayWallet();
    for (const mfa of [[], ['sms']]) {
      signIn(wallet, { mfa });
      expect(await statusNow()).toBe('no-mfa');
    }
  });

  it('has no wallet until Privy has connected its own one at the session’s address', async () => {
    const wallet = await throwawayWallet();
    const cases = {
      'nothing connected': [],
      'another address': [connected(FRIEND)],
      'an extension holding the same address': [connected(wallet.address, false)],
    };
    for (const [name, wallets] of Object.entries(cases)) {
      signIn(wallet, { wallets });
      expect(await statusNow(), name).toBe('no-wallet');
    }
    signIn(wallet);
    privy.ready = false;
    expect(await statusNow(), 'still loading').toBe('no-wallet');
  });

  it('shows no address, and has no wallet, when the session has none of its own', async () => {
    const wallet = await throwawayWallet();
    const sessions = {
      'signed out': null,
      'a wallet the person imported': account(wallet.address, { imported: true }),
      'a wallet on another chain': account(wallet.address, { chainType: 'ethereum' }),
      'something that is not an address': account('not-an-address'),
    };
    for (const [name, own] of Object.entries(sessions)) {
      signIn(wallet);
      privy.user = own && { linkedAccounts: [own], mfaMethods: ['passkey'] };
      const now = (await runHook(useSigner, undefined)).now();
      expect([now.status, now.wallet], name).toEqual(['no-wallet', null]);
    }
  });
});

describe('useSigner: what it asks of Privy', () => {
  it('signs a message with the session’s wallet after the passkey, Privy’s sheet hidden', async () => {
    const wallet = await throwawayWallet();
    signIn(wallet, { wallets: [connected(wallet.address, false), connected(wallet.address)] });
    const signer = (await runHook(useSigner, undefined)).now();
    const signed = await signer.signMessage(contactFor(wallet.address));
    if (!signed.ok) throw new Error(signed.failure);
    expect(privy.asked).toEqual([
      { what: 'passkey' },
      {
        what: 'message',
        input: {
          message: signed.value.bytes,
          wallet: privy.wallets[1],
          options: { uiOptions: { showWalletUIs: false } },
        },
      },
    ]);
    // Compared by identity too: the extension's wallet is equal in every field but one.
    expect(privy.asked[1]?.input?.['wallet']).toBe(privy.wallets[1]);
  });

  it('signs a checked transaction on mainnet, and only the copy handed over last', async () => {
    const wallet = await throwawayWallet();
    signIn(wallet);
    const [shown, fresh] = [await checkedSend(wallet.address), await checkedSend(wallet.address)];
    const signer = (await runHook(useSigner, undefined)).now();
    const signed = await signer.signCheckedTransaction(shown, () => Promise.resolve(fresh));
    expect(signed.ok).toBe(true);
    expect(privy.asked.map(({ what }) => what)).toEqual(['passkey', 'transaction']);
    const { transaction, ...rest } = privy.asked[1]?.input ?? {};
    expect(Buffer.from(transaction as Uint8Array).toString('base64')).toBe(fresh.transaction.wire);
    expect(rest).toEqual({
      wallet: privy.wallets[0],
      chain: 'solana:mainnet',
      options: { uiOptions: { showWalletUIs: false } },
    });
  });

  it('times the passkey and the signature with a clock that runs', async () => {
    const wallet = await throwawayWallet();
    signIn(wallet);
    const clock = vi.spyOn(performance, 'now');
    const signer = (await runHook(useSigner, undefined)).now();
    clock.mockClear();
    let time = 0;
    clock.mockImplementation(() => (time += 7));
    const signed = await signer.signMessage(contactFor(wallet.address));
    clock.mockRestore();
    expect(signed.ok && signed.timing).toEqual({ mfaMs: 7, signMs: 7 });
  });

  it('asks Privy for nothing while the browser, the wallet or the passkey is missing', async () => {
    const wallet = await throwawayWallet();
    const checked = await checkedSend(wallet.address);
    const latest = () => Promise.resolve(checked);
    const refuse = async (failure: string) => {
      const signer = (await runHook(useSigner, undefined)).now();
      const answers = [
        await signer.signMessage(contactFor(wallet.address)),
        await signer.signCheckedTransaction(checked, latest),
        await signer.signAllowance({} as never, () => Promise.resolve(null)),
      ];
      for (const answer of answers) expect(answer).toEqual({ ok: false, failure });
    };
    signIn(wallet, { mfa: [] });
    await refuse('mfa_not_enrolled');
    signIn(wallet, { wallets: [] });
    await refuse('wallet_unavailable');
    signIn(wallet);
    vi.mocked(signatureSupport).mockResolvedValue(false);
    await refuse('not_supported');
    expect(privy.asked).toEqual([]);
  });
});
