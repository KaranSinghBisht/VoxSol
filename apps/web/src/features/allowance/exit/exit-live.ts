import type { Address } from '@solana/kit';
import { discoverAllowances, type Discovery } from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { portfolioSnapshot } from '@/features/portfolio/loaded-holdings';
import type { Signed } from '@/features/signing/prompt-then-sign';
import type { LatestPermit, SignedPermit } from '@/features/signing/sign-allowance';
import { signDevice } from '@/features/signing/sign-device';
import { readBalances, type BalancesRead } from '../balances';
import { ALLOWANCE_ENABLED } from '../enabled';
import { allowanceConnection, PRESET_STORE } from '../database';
import { deleteDeviceKey, loadDeviceSigner } from '../device/key';
import { openDeviceKeyStore } from '../device/store';
import { startedHere } from '../started-here';
import { stopSlotOf } from './stop-slot';
import { gateMoveHome, gateStop, gateStopAndHome } from '../gate/exit';
import { gateSweep as sweepFloat } from '../gate/sweep';
import { followAllowance } from '../gate/follow';
import { allowanceJournal } from '../gate/journal';
import type { AllowancePermit } from '../gate/permit';
import { resendAllowance, submitAllowance } from '../gate/submit';
import type { DeviceLook, ExitMachineDeps, SignResult } from './exit-runtime';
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

/**
 * Loaded on every call. Absent only when the store says the key is gone.
 * Any other problem, or a throw, means the key may still be on this phone.
 */
async function deviceAddress(userId: string): Promise<DeviceLook> {
  try {
    const store = await openDeviceKeyStore();
    const loaded = await loadDeviceSigner(store, userId);
    if (loaded.ok) return { status: 'found', address: loaded.signer.address };
    if (loaded.problem === 'absent') return { status: 'absent' };
    return { status: 'unreadable' };
  } catch {
    return { status: 'unreadable' };
  }
}

/** The stop was the consent. This signs a sweep only, and it checks that before the key is loaded. */
async function signSweep(
  userId: string,
  permit: AllowancePermit,
  now: () => number,
): Promise<SignResult> {
  if (permit.summary.operation !== 'sweep') return { ok: false, failure: 'not_checked' };
  try {
    const store = await openDeviceKeyStore();
    const loaded = await loadDeviceSigner(store, userId);
    if (!loaded.ok) return { ok: false, failure: 'wallet_unavailable' };
    const signed = await signDevice(loaded.signer, permit, () => Promise.resolve(permit), now);
    if (!signed.ok) return { ok: false, failure: signed.failure };
    return { ok: true, value: { permit: signed.value.permit, bytes: signed.value.bytes } };
  } catch {
    return { ok: false, failure: 'wallet_unavailable' };
  }
}

/**
 * A failed read is null. A missing account was read, and it holds no lamports.
 * `minSlot` is the stop's slot: an answer from an older slot is unknown, not zero.
 */
async function lamportsOf(
  chain: BrowserChain,
  address: Address,
  minSlot?: bigint | null,
): Promise<bigint | null> {
  try {
    const result = await chain.getAccountInfo(address, undefined, minSlot ?? undefined);
    if (!result.ok) return null;
    if (typeof minSlot === 'bigint' && result.value.contextSlot < minSlot) return null;
    if (result.value.value === null) return 0n;
    return result.value.value.lamports;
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

/** The slot a finalized read was taken at. Null when the node does not answer. */
async function finalizedSlotOf(chain: BrowserChain): Promise<bigint | null> {
  try {
    const point = await chain.getFinalizedPoint();
    if (!point.ok) return null;
    return point.value.contextSlot;
  } catch {
    return null;
  }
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
    gateSweep: (config, device, balance) =>
      sweepFloat({ device, main: input.wallet, balance, config }, { chain, now }),
    signSweep: (permit) => signSweep(input.userId, permit, now),
    lamportsOf: (address, minSlot) => lamportsOf(chain, address, minSlot),
    finalizedSlot: () => finalizedSlotOf(chain),
    startedConfigs: () => startedHere(input.userId, () => journal.get(input.userId)),
    journal,
    deleteKey: () => removeKey(input.userId),
    gateStop: (read) => gateStop(read, { chain, now }),
    gateMoveHome: (read, choices) => gateMoveHome(read, choices, { chain, now }),
    gateStopAndHome: (read, choices) => gateStopAndHome(read, choices, { chain, now }),
    sign: (permit, latest) => signedPermit(input.sign, permit, latest),
    submit: (permit, signed) =>
      submitAllowance({ permit, signed, userId: input.userId, chain, journal }),
    follow: async (sent) => {
      const look = await followAllowance(chain, sent, journal);
      return { ...look, slot: await stopSlotOf(chain, sent, look.verdict) };
    },
    resend: (sent) => resendAllowance(chain, sent),
    height: () => heightOf(chain),
    language: input.language,
    prices: () => priceBook(input.language),
  };
}
