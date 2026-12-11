import type { Address } from '@solana/kit';
import type { RawAccount } from '@voxsol/solana/observe';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { portfolioSnapshot } from '@/features/portfolio/loaded-holdings';
import type { Signed } from '@/features/signing/prompt-then-sign';
import type { LatestPermit, SignedPermit } from '@/features/signing/sign-allowance';
import { readBalances, type BalancesRead } from '../balances';
import { ALLOWANCE_ENABLED } from '../enabled';
import { allowanceConnection, PRESET_STORE } from '../database';
import { deleteDeviceKey, loadDeviceSigner } from '../device/key';
import { openDeviceKeyStore } from '../device/store';
import { discoverAllowances, type Discovery } from '../discover';
import { gateMoveHome, gateStop, gateStopAndHome } from '../gate/exit';
import { followAllowance } from '../gate/follow';
import { allowanceJournal } from '../gate/journal';
import type { AllowancePermit } from '../gate/permit';
import { resendAllowance, submitAllowance } from '../gate/submit';
import type { ExitMachineDeps, SignResult } from './exit-runtime';
import type { PriceBook } from './sheet-lines';

/**
 * The chain, the journal and the device key, as the state machine asks for
 * them. A failed read throws, so a missing account stays a missing account
 * and a dead RPC stays unavailable. `lamportsOf` is the exception: a missing
 * account is zero lamports, and a throw is null. The same `now` is the one
 * the gate times the permit by.
 */

export interface LiveExitInput {
  readonly userId: string;
  readonly wallet: Address;
  readonly chain: BrowserChain;
  readonly sign: (permit: AllowancePermit, latest: LatestPermit) => Promise<Signed<SignedPermit>>;
  readonly language: () => 'en' | 'hi';
}

function schedule(run: () => void, ms: number): () => void {
  const handle = setTimeout(run, ms);
  return () => {
    clearTimeout(handle);
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function accountOf(chain: BrowserChain, address: Address): Promise<RawAccount | null> {
  const result = await chain.getAccountInfo(address);
  if (!result.ok) throw new Error('chain');
  return result.value.value;
}

async function rentOf(chain: BrowserChain, dataLength: number): Promise<bigint> {
  const result = await chain.getMinimumBalanceForRentExemption(dataLength);
  if (!result.ok) throw new Error('chain');
  return result.value;
}

function balanceRead(chain: BrowserChain): BalancesRead {
  return {
    account: (address) => accountOf(chain, address),
    accounts: (addresses) => chain.check.rpc.getAccounts(addresses),
    rentExemption: (dataLength) => rentOf(chain, dataLength),
  };
}

function discover(chain: BrowserChain, wallet: Address): Promise<Discovery> {
  return discoverAllowances(wallet, (addresses) => chain.check.rpc.getAccounts(addresses));
}

/** A throw is no evidence. This does not create a key. */
async function recall(userId: string): Promise<boolean> {
  try {
    const store = await openDeviceKeyStore();
    const loaded = await loadDeviceSigner(store, userId);
    if (loaded.ok) return true;
    return await allowanceConnection(() => indexedDB).run((db) => presetPresent(db, userId));
  } catch {
    // IndexedDB throwing is no evidence of an allowance, not a failed scan.
    return false;
  }
}

function presetPresent(db: IDBDatabase, userId: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(PRESET_STORE, 'readonly');
    const request = transaction.objectStore(PRESET_STORE).get(userId);
    transaction.oncomplete = () => {
      const row: unknown = request.result;
      resolve(row !== undefined && row !== null);
    };
    transaction.onerror = () => {
      reject(transaction.error ?? new Error('preset'));
    };
    transaction.onabort = () => {
      reject(transaction.error ?? new Error('preset'));
    };
  });
}

/** Loaded on every call. A missing key is null, not a cached "already deleted". */
async function deviceAddress(userId: string): Promise<Address | null> {
  try {
    const store = await openDeviceKeyStore();
    const loaded = await loadDeviceSigner(store, userId);
    if (!loaded.ok) return null;
    return loaded.signer.address;
  } catch {
    return null;
  }
}

/** A failed read is null. A missing account was read, and it holds no lamports. */
async function lamportsOf(chain: BrowserChain, address: Address): Promise<bigint | null> {
  try {
    const account = await accountOf(chain, address);
    if (account === null) return 0n;
    return account.lamports;
  } catch {
    return null;
  }
}

/** `{ ok: false }` is a failed delete. The screen must not claim the key is gone. */
async function removeKey(userId: string): Promise<void> {
  const store = await openDeviceKeyStore();
  const removed = await deleteDeviceKey(store, userId);
  if (!removed.ok) throw new Error('not-deleted');
}

async function heightOf(chain: BrowserChain): Promise<bigint | null> {
  const point = await chain.getFinalizedPoint();
  if (!point.ok) return null;
  return point.value.value.height;
}

function priceBook(language: () => 'en' | 'hi'): PriceBook | null {
  const snapshot = portfolioSnapshot();
  if (snapshot.status !== 'ready' || snapshot.pricesUnavailable) return null;
  const { currency, tokens } = snapshot;
  return {
    currency,
    locale: language(),
    price(symbol) {
      const row = tokens.find((token) => token.symbol === symbol);
      return row === undefined ? null : row.price;
    },
  };
}

async function signedPermit(
  sign: LiveExitInput['sign'],
  permit: AllowancePermit,
  latest: LatestPermit,
): Promise<SignResult> {
  const signed = await sign(permit, latest);
  if (!signed.ok) return { ok: false, failure: signed.failure };
  return { ok: true, value: signed.value };
}

export function liveExitDeps(input: LiveExitInput): ExitMachineDeps {
  const chain = input.chain;
  const journal = allowanceJournal(() => indexedDB);
  const now = () => Date.now();
  return {
    userId: input.userId,
    wallet: input.wallet,
    enabled: ALLOWANCE_ENABLED,
    now,
    schedule,
    delay: wait,
    discover: () => discover(chain, input.wallet),
    balances: (config) => readBalances(config, input.wallet, balanceRead(chain)),
    recall: () => recall(input.userId),
    deviceAddress: () => deviceAddress(input.userId),
    lamportsOf: (address) => lamportsOf(chain, address),
    journal,
    deleteKey: () => removeKey(input.userId),
    gateStop: (read) => gateStop(read, { chain, now }),
    gateMoveHome: (read, choices) => gateMoveHome(read, choices, { chain, now }),
    gateStopAndHome: (read, choices) => gateStopAndHome(read, choices, { chain, now }),
    sign: (permit, latest) => signedPermit(input.sign, permit, latest),
    submit: (permit, signed) =>
      submitAllowance({ permit, signed, userId: input.userId, chain, journal }),
    follow: (sent) => followAllowance(chain, sent, journal),
    resend: (sent) => resendAllowance(chain, sent),
    height: () => heightOf(chain),
    language: input.language,
    prices: () => priceBook(input.language),
  };
}
