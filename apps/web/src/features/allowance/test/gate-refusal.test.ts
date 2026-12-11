import { generateKeyPairSigner, getAddressDecoder, type Address } from '@solana/kit';
import { TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { USDC } from '@voxsol/allowance/testing';
import { describe, expect, it } from 'vitest';
import { ALLOWANCE_ENABLED } from '../enabled';
import { gateMoveHome, gateStop } from '../gate';
import { broadcastAfterJournal } from '../gate/broadcast';
import { allowanceJournal, type JournalEntry } from '../gate/journal';
import { allowanceLock } from '../gate/lock';
import { submitAllowance } from '../gate/submit';
import type { AllowanceChain, ExitChoices, SentAllowance } from '../gate/types';
import type { SimulateExactRequest } from '@/features/chain/simulate-exact';
import type { AccountState, ObservedAccount } from '@voxsol/solana/observe';
import { signAllowance } from '@/features/signing/sign-allowance';
import type { SigningDeps } from '@/features/signing/sign-steps';
import { signLikePrivy } from '@/features/signing/test/checked-send';
import {
  addForeignRole,
  betaWorld,
  chainOf,
  factsOf,
  rootWorld,
  type ExitWorld,
} from './exit-world';
import { SYSTEM_PROGRAM } from './helpers';
import type { LiteChain } from './litesvm-chain';
import { memoryLocks } from './memory';

const NOW = 8_000;
const KEEP: ExitChoices = { unwrapSol: false, closeTokenAccounts: false };
const BOTH: ExitChoices = { unwrapSol: true, closeTokenAccounts: true };
const CONFIG = getAddressDecoder().decode(new Uint8Array(32).fill(3));

function signing(world: ExitWorld): SigningDeps {
  const main = world.main;
  return {
    signer: {
      wallet: main.address,
      mfaEnrolled: true,
      promptMfa: () => Promise.resolve(),
      cancelMfa: () => undefined,
      signMessage: () => Promise.resolve(new Uint8Array()),
      signTransaction: (bytes) => signLikePrivy(bytes, main.keyPair, main.address),
    },
    supported: true,
    now: () => NOW,
  };
}

function openThrows(): IDBFactory {
  return {
    open: () => {
      throw new Error('indexedDB down');
    },
  } as unknown as IDBFactory;
}

function openHangs(): IDBFactory {
  return { open: () => ({}) as IDBOpenDBRequest } as unknown as IDBFactory;
}

function unusedChain(): AllowanceChain {
  const fail = (): Promise<never> => Promise.reject(new Error('the chain was asked'));
  return {
    getLatestBlockhash: fail,
    simulateExact: fail,
    getMinimumBalanceForRentExemption: fail,
    sendTransaction: fail,
    check: { loadLookupTables: fail },
    getSignatureStatus: fail,
    getFinalizedPoint: fail,
    historyWindow: () => {
      throw new Error('the chain was asked');
    },
  };
}

/** What sends once the journal is written, with nothing to take back unless a test says so. */
const broadcast = (
  input: Omit<Parameters<typeof broadcastAfterJournal>[0], 'undo'> & {
    readonly undo?: () => Promise<unknown>;
  },
) => broadcastAfterJournal({ undo: () => Promise.resolve(), ...input });

function payEntry(): JournalEntry {
  return {
    userId: 'user',
    operation: 'pay',
    config: CONFIG,
    signature: 'pay-sig',
    signedWire: new Uint8Array([1]),
    lastValidBlockHeight: 1n,
    committedAtMs: NOW,
  };
}

function paySent(): SentAllowance {
  return {
    signature: 'pay-sig',
    operation: 'pay',
    config: CONFIG,
    signedWire: new Uint8Array([1]),
    lifeBound: 151n,
  };
}

function plain(lamports: bigint): AccountState {
  return {
    lamports,
    programOwner: SYSTEM_PROGRAM,
    executable: false,
    dataLength: 0,
    token: null,
  };
}

function gainedLamports(address: Address): ObservedAccount {
  return { address, before: plain(1n), after: plain(2n), userControlled: false };
}

function gainedTokens(address: Address): ObservedAccount {
  const state = (amount: bigint): AccountState => ({
    lamports: 2_039_280n,
    programOwner: TOKEN_PROGRAM_ADDRESS,
    executable: false,
    dataLength: 165,
    token: {
      mint: USDC,
      owner: address,
      amount,
      delegate: null,
      delegatedAmount: 0n,
      isNative: false,
      closeAuthority: null,
      extensions: new Uint8Array(),
    },
  });
  return { address, before: state(0n), after: state(5n), userControlled: false };
}

function appendAccount(chain: LiteChain, account: ObservedAccount): AllowanceChain {
  return {
    ...chain,
    simulateExact: async (request: SimulateExactRequest) => {
      const exact = await chain.simulateExact(request);
      if (!exact.ok) return exact;
      return {
        ...exact,
        observed: { ...exact.observed, accounts: [...exact.observed.accounts, account] },
      };
    },
  };
}

describe('refusals around an exit', () => {
  it('does not ask the chain again when the read found nothing', async () => {
    let calls = 0;
    const missing = () => {
      calls += 1;
      return Promise.resolve(null);
    };
    const deps = { chain: unusedChain(), now: () => NOW };
    expect(await gateStop(missing, deps)).toEqual({ ok: false, code: 'chain_unavailable' });
    expect(calls).toBe(1);
    let thrown = 0;
    const failing = () => {
      thrown += 1;
      return Promise.reject(new Error('down'));
    };
    expect(await gateMoveHome(failing, KEEP, deps)).toEqual({
      ok: false,
      code: 'chain_unavailable',
    });
    expect(thrown).toBe(1);
  });

  it('refuses a fee payer and a wallet that are not this account, before simulation', async () => {
    const world = await rootWorld();
    const facts = await factsOf(world);
    const chain = chainOf(world);
    let sims = 0;
    const watched = {
      ...chain,
      simulateExact: (request: SimulateExactRequest) => {
        sims += 1;
        return chain.simulateExact(request);
      },
    };
    const deps = { chain: watched, now: () => NOW };
    const other = (await generateKeyPairSigner()).address;
    expect(await gateStop(() => Promise.resolve({ ...facts, session: other }), deps)).toEqual({
      ok: false,
      code: 'fee_payer',
    });
    const lied = { ...facts, balances: { ...facts.balances, wallet: other } };
    expect(await gateStop(() => Promise.resolve(lied), deps)).toEqual({
      ok: false,
      code: 'wallet_mismatch',
    });
    expect(sims).toBe(0);
  });

  it('refuses a config the simulation did not leave as the check requires', async () => {
    const world = await rootWorld();
    await addForeignRole(world);
    const chain = chainOf(world);
    const tampered = {
      ...chain,
      simulateExact: async (request: SimulateExactRequest) => {
        const exact = await chain.simulateExact(request);
        if (!exact.ok) return exact;
        const flipped = Uint8Array.from(exact.configAfter);
        const last = flipped.length - 1;
        const byte = flipped[last];
        if (byte === undefined) return exact;
        flipped[last] = byte ^ 0xff;
        return { ...exact, configAfter: flipped };
      },
    };
    const gated = await gateStop(() => factsOf(world), { chain: tampered, now: () => NOW });
    expect(gated.ok, chain.lastFailure()).toBe(false);
    if (gated.ok) return;
    expect(gated.code).toBe('role_changed');
  });

  it('refuses a stranger who gains lamports outside the exit', async () => {
    const world = await rootWorld();
    await addForeignRole(world);
    const stranger = (await generateKeyPairSigner()).address;
    const chain = chainOf(world);
    const gated = await gateStop(() => factsOf(world), {
      chain: appendAccount(chain, gainedLamports(stranger)),
      now: () => NOW,
    });
    expect(gated).toEqual({ ok: false, code: 'unexpected_lamports' });
  });

  it('refuses a stranger who gains tokens the move did not list', async () => {
    const world = await betaWorld();
    const stranger = (await generateKeyPairSigner()).address;
    const chain = chainOf(world);
    const gated = await gateMoveHome(() => factsOf(world), KEEP, {
      chain: appendAccount(chain, gainedTokens(stranger)),
      now: () => NOW,
    });
    expect(gated).toEqual({ ok: false, code: 'unexpected_tokens' });
  });

  it('mints nothing when simulation fails', async () => {
    const world = await rootWorld();
    await addForeignRole(world);
    const chain = chainOf(world);
    const failed = {
      ...chain,
      simulateExact: () =>
        Promise.resolve({ ok: false as const, reason: 'simulation_failed' as const }),
    };
    expect(await gateStop(() => factsOf(world), { chain: failed, now: () => NOW })).toEqual({
      ok: false,
      code: 'simulation_failed',
    });
  });

  it('lets an exit through while another tab holds the lock', async () => {
    const world = await rootWorld();
    await addForeignRole(world);
    const locks = memoryLocks();
    let release: () => void = () => undefined;
    const held = allowanceLock(
      locks,
      'user',
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    await Promise.resolve();
    expect(await allowanceLock(locks, 'user', () => Promise.resolve('pay'))).toEqual({
      ok: false,
      code: 'busy',
    });
    const chain = chainOf(world);
    const gated = await gateStop(() => factsOf(world), { chain, now: () => NOW });
    expect(gated.ok, chain.lastFailure()).toBe(true);
    release();
    await held;
  });

  it('pin mismatching, API down, flag off, Web Locks missing, and IndexedDB throwing, all at once, the user can still stop and move money home', async () => {
    expect(ALLOWANCE_ENABLED).toBe(false);
    expect(await allowanceLock(null, 'user', () => Promise.resolve(1))).toEqual({
      ok: false,
      code: 'locks_unavailable',
    });
    const throwing = allowanceJournal(() => openThrows());
    let paySends = 0;
    expect(
      await broadcast({
        operation: 'pay',
        put: () => throwing.put(payEntry()),
        send: () => {
          paySends += 1;
          return Promise.resolve({ ok: true, value: 'no' });
        },
        sent: paySent(),
        delay: () => Promise.resolve(),
      }),
    ).toEqual({ ok: false, code: 'journal_failed' });
    expect(paySends).toBe(0);

    const world = await betaWorld();
    const chain = chainOf(world);
    const home = await gateMoveHome(() => factsOf(world), BOTH, { chain, now: () => NOW });
    expect(home.ok, chain.lastFailure()).toBe(true);
    if (!home.ok) return;
    const homeSigned = await signAllowance(signing(world), home.permit, () =>
      Promise.resolve(home.permit),
    );
    expect(homeSigned.ok).toBe(true);
    if (!homeSigned.ok) return;
    let sends = 0;
    const watched = {
      ...chain,
      sendTransaction: (encoded: string) => {
        sends += 1;
        return chain.sendTransaction(encoded);
      },
    };
    const moved = await submitAllowance({
      permit: homeSigned.value.permit,
      signed: homeSigned.value.bytes,
      userId: 'user',
      chain: watched,
      journal: allowanceJournal(() => openThrows()),
      delay: () => Promise.resolve(),
    });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.journaled).toBe(false);
    expect(moved.accepted).toBe(true);
    const stopped = await gateStop(() => factsOf(world), { chain, now: () => NOW });
    expect(stopped.ok, chain.lastFailure()).toBe(true);
    if (!stopped.ok) return;
    const stopSigned = await signAllowance(signing(world), stopped.permit, () =>
      Promise.resolve(stopped.permit),
    );
    expect(stopSigned.ok).toBe(true);
    if (!stopSigned.ok) return;
    const left = await submitAllowance({
      permit: stopSigned.value.permit,
      signed: stopSigned.value.bytes,
      userId: 'user',
      chain: watched,
      journal: allowanceJournal(() => openHangs()),
      delay: () => Promise.resolve(),
    });
    expect(left.ok).toBe(true);
    if (!left.ok) return;
    expect(left.journaled).toBe(false);
    expect(left.accepted).toBe(true);
    expect(sends).toBe(2);
  }, 60_000);
});
