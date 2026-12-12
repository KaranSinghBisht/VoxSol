import { isAddress, type Address } from '@solana/kit';
import { getWallets } from '@wallet-standard/app';
import { fail, pass, type Check } from '../codes';

export type StandardWallet = ReturnType<ReturnType<typeof getWallets>['get']>[number];

const MAINNET = 'solana:mainnet';

export interface SessionAccount {
  readonly walletName: string;
  readonly address: Address;
  /** The wallet's own account object, passed back when it signs. */
  readonly account: unknown;
  readonly wallet: StandardWallet;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isAccount(
  value: unknown,
): value is { readonly address: string; readonly chains: readonly string[] } {
  if (!isRecord(value) || typeof value['address'] !== 'string' || !Array.isArray(value['chains'])) {
    return false;
  }
  return value['chains'].every((chain) => typeof chain === 'string');
}

const CONNECT = 'standard:connect';
const SIGN_AND_SEND = 'solana:signAndSendTransaction';
const SIGN = 'solana:signTransaction';

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isFeatureRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function canListWallet(wallet: {
  readonly chains: unknown;
  readonly features: unknown;
}): boolean {
  try {
    if (!isStringList(wallet.chains) || !isFeatureRecord(wallet.features)) return false;
    if (!wallet.chains.includes(MAINNET)) return false;
    if (!(CONNECT in wallet.features)) return false;
    return SIGN_AND_SEND in wallet.features || SIGN in wallet.features;
  } catch {
    return false;
  }
}

/** Two wallets with one name get the signing words and a number, so the buttons differ. */
export function walletButtonLabel(
  wallet: { readonly name: string; readonly features: object },
  listed: readonly { readonly name: string; readonly features: object }[],
): string {
  const same = listed.filter((item) => item.name === wallet.name);
  if (same.length < 2) return wallet.name;
  const mode = SIGN_AND_SEND in wallet.features ? 'sign and send' : 'sign';
  const place = same.findIndex((item) => item === wallet) + 1;
  return `${wallet.name}, ${mode}, ${String(place)}`;
}

export function listedWallets(): readonly StandardWallet[] {
  return getWallets()
    .get()
    .filter((wallet) => {
      try {
        return canListWallet(wallet);
      } catch {
        return false;
      }
    });
}

export function watchWallets(onChange: () => void): () => void {
  const wallets = getWallets();
  const offRegister = wallets.on('register', () => {
    onChange();
  });
  const offUnregister = wallets.on('unregister', () => {
    onChange();
  });
  return () => {
    offRegister();
    offUnregister();
  };
}

/** Connects one wallet and keeps every mainnet account it returns. */
export async function connectWallet(
  wallet: StandardWallet,
): Promise<Check<readonly SessionAccount[]>> {
  const features = isRecord(wallet.features) ? wallet.features : null;
  const connectFeature = features === null ? null : features['standard:connect'];
  const connect = isRecord(connectFeature) ? connectFeature['connect'] : null;
  if (typeof connect !== 'function') return fail('wallet_unsupported');
  try {
    const result: unknown = await connect.call(connectFeature);
    return accountsOf(wallet, result);
  } catch {
    return fail('wallet_rejected');
  }
}

function accountsOf(wallet: StandardWallet, result: unknown): Check<readonly SessionAccount[]> {
  if (!isRecord(result) || !Array.isArray(result['accounts'])) return fail('wallet_rejected');
  const accounts = result['accounts'].filter(isAccount).flatMap((account) => {
    if (!account.chains.includes(MAINNET) || !isAddress(account.address)) return [];
    const session: SessionAccount = {
      walletName: wallet.name,
      address: account.address,
      account,
      wallet,
    };
    return [session];
  });
  if (accounts.length === 0) return fail('wallet_unsupported');
  return pass(accounts);
}
