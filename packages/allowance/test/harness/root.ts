// A main-wallet observation: the session wallet is the "user", and only its
// own token accounts are marked as the user's. Allowance accounts are read
// too, so the ledger can see them, but they are not the user's.

import { generateKeyPairSigner, lamports, type Address, type KeyPairSigner } from '@solana/kit';
import { getTokenSize } from '@solana-program/token';
import { observeChange, type ObservedChange, type RawAccount } from '@voxsol/solana/observe';
import type { LiteSVM } from 'litesvm';
import { expect } from 'vitest';

import {
  findAllowanceTokenAccount,
  planSetup,
  readAllowance,
  type AllowanceView,
  type ExpectedHome,
  type ExpectedSetup,
  type ExpectedStop,
  type ExpectedStopAndHome,
  type PlannedEffect,
  type PlannedTransaction,
  type SetupInput,
  type SetupPlan,
} from '../../src';
import { SYSTEM_PROGRAM_ADDRESS } from '../../src/program';
import { SOL, makeContacts, type Contact } from './allowance';
import { betaInput, type BetaOptions } from './beta';
import { BUDGET } from './observe';
import { decodePlanned, expectPlanned, sendPlanned } from './plan';
import { PRIORITY_FEE, createSvm } from './svm';
import { ata, fundAta, setAllMints, USDC, USDT, WSOL } from './tokens';

export const ROOT_FEE = 5_000n + PRIORITY_FEE;

function jsonable(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

export interface PlannedBeta {
  readonly svm: LiteSVM;
  readonly main: KeyPairSigner;
  readonly device: KeyPairSigner;
  readonly contacts: readonly Contact[];
  readonly input: SetupInput;
  readonly plan: SetupPlan;
}

/** Plans a setup and does not send it, so each transaction can be checked on its own. */
export async function planBeta(options: BetaOptions = {}): Promise<PlannedBeta> {
  const svm = createSvm();
  setAllMints(svm);
  const main = await generateKeyPairSigner();
  const device = await generateKeyPairSigner();
  svm.airdrop(main.address, lamports(10n * SOL));
  await fundAta(svm, main.address, USDC, 100n * 1_000_000n);
  await fundAta(svm, main.address, USDT, 100n * 1_000_000n);
  const contacts = await makeContacts(svm, options.contacts ?? 3);
  const input = betaInput(main, device, contacts, options);
  const plan = expectPlanned(await planSetup(input));
  return { svm, main, device, contacts, input, plan };
}

function raw(svm: LiteSVM, at: Address): RawAccount | null {
  const account = svm.getAccount(at);
  if (!account.exists) return null;
  return {
    lamports: account.lamports,
    programOwner: account.programAddress,
    executable: account.executable,
    data: Uint8Array.from(account.data),
  };
}

export interface MainObservation {
  readonly observed: ObservedChange;
  readonly before: ReadonlyMap<Address, RawAccount | null>;
}

/** Sends `planned` and observes it as the main wallet, the way a root signature is checked. */
export async function observeMain(
  svm: LiteSVM,
  planned: PlannedTransaction,
  main: KeyPairSigner,
  extra: readonly Address[] = [],
): Promise<MainObservation> {
  const decoded = await decodePlanned(svm, planned);
  const writable = decoded.accounts
    .filter((account) => account.writable)
    .map((account) => account.address);
  const own = await Promise.all([
    ata(main.address, USDC),
    ata(main.address, USDT),
    ata(main.address, WSOL),
  ]);
  const addresses = [...new Set([main.address, ...writable, ...own, ...extra])];
  const beforeList = addresses.map((at) => raw(svm, at));
  const outcome = await sendPlanned(svm, planned, main);
  expect(outcome.ok, JSON.stringify(outcome, jsonable)).toBe(true);
  const after = addresses.map((at) => raw(svm, at));
  const observed = observeChange({
    transaction: decoded,
    computeBudget: BUDGET,
    wallet: main.address,
    userTokenAccounts: own,
    addresses,
    before: beforeList,
    simulation: {
      failed: false,
      accounts: after,
      fee: null,
      preBalances: null,
      preTokenBalances: null,
      loadedAddresses: null,
    },
  });
  if (!observed.ok) expect.fail(`Not observed: ${observed.reason}`);
  const before = new Map(addresses.map((at, index) => [at, beforeList[index] ?? null]));
  return { observed: observed.value, before };
}

export function readConfig(svm: LiteSVM, config: Address, slot = 0n): AllowanceView {
  const account = svm.getAccount(config);
  if (!account.exists) throw new Error('No config account');
  return readAllowance(account.data, slot);
}

function rentOf(svm: LiteSVM, bytes: number): bigint {
  return svm.minimumBalanceForRentExemption(BigInt(bytes));
}

function heldRent(svm: LiteSVM, account: RawAccount | null): bigint {
  if (account === null) return 0n;
  return rentOf(svm, account.data.length);
}

/** What opening a token account costs the payer: its rent, less lamports already at the address. */
export function openingCost(svm: LiteSVM, before: RawAccount | null): bigint {
  const rent = rentOf(svm, getTokenSize());
  if (before === null) return rent;
  if (before.programOwner !== SYSTEM_PROGRAM_ADDRESS) return 0n;
  return before.lamports < rent ? rent - before.lamports : 0n;
}

function lengthOf(svm: LiteSVM, at: Address): number {
  const account = svm.getAccount(at);
  return account.exists ? account.data.length : 0;
}

/**
 * The lamports a setup transaction's effects say each account gains, with
 * rents taken from the rent-exempt minimum of the account's data length.
 * Not copied from the lamport deltas.
 */
export function setupGains(
  svm: LiteSVM,
  effects: readonly PlannedEffect[],
  before: ReadonlyMap<Address, RawAccount | null>,
  config: Address,
  wallet: Address,
): Map<Address, bigint> {
  const gains = new Map<Address, bigint>();
  const add = (at: Address, amount: bigint) => gains.set(at, (gains.get(at) ?? 0n) + amount);
  const configBefore = before.get(config) ?? null;
  const configGain = rentOf(svm, lengthOf(svm, config)) - heldRent(svm, configBefore);
  if (configGain > 0n) add(config, configGain);
  for (const effect of effects) {
    if (effect.kind === 'create_allowance') {
      const prior = before.get(wallet) ?? null;
      add(wallet, rentOf(svm, lengthOf(svm, wallet)) - heldRent(svm, prior));
    } else if (effect.kind === 'open_token_account') {
      add(effect.account, openingCost(svm, before.get(effect.account) ?? null));
    } else if (effect.kind === 'wrap_sol') {
      add(effect.account, effect.lamports);
    } else if (effect.kind === 'move_sol') {
      add(effect.to, effect.lamports);
    }
  }
  return gains;
}

export function expectedSetup(
  svm: LiteSVM,
  planned: PlannedTransaction,
  before: ReadonlyMap<Address, RawAccount | null>,
  input: SetupInput,
  config: Address,
  wallet: Address,
  withId: boolean,
): ExpectedSetup {
  const gains = setupGains(svm, planned.effects, before, config, wallet);
  const tokens: ExpectedSetup['tokens'] = [];
  const created: ExpectedSetup['createdTokenAccounts'] = [];
  for (const effect of planned.effects) {
    if (effect.kind === 'wrap_sol') {
      tokens.push({ mint: WSOL, amount: effect.lamports, to: effect.account, from: null });
    } else if (effect.kind === 'move_token') {
      tokens.push({ mint: effect.mint, amount: effect.amount, to: effect.to, from: effect.from });
    } else if (effect.kind === 'open_token_account') {
      created.push({ account: effect.account, mint: effect.mint, owner: effect.owner });
    }
  }
  return {
    kind: 'setup',
    main: input.main,
    config,
    wallet,
    device: input.device,
    maxPriorityFeeLamports: PRIORITY_FEE,
    ...(withId ? { id: input.id } : {}),
    lamportGains: [...gains].map(([address, lamports]) => ({ address, lamports })),
    tokens,
    createdTokenAccounts: created,
  };
}

export function expectedStop(
  main: Address,
  config: Address,
  wallet: Address,
  rentClaimer: Address,
): ExpectedStop {
  return {
    kind: 'stop',
    main,
    config,
    wallet,
    rentClaimer,
    maxPriorityFeeLamports: PRIORITY_FEE,
  };
}

export function homeParts(
  svm: LiteSVM,
  wallet: Address,
  effects: readonly PlannedEffect[],
  before: ReadonlyMap<Address, RawAccount | null>,
): Pick<ExpectedHome, 'tokens' | 'closes' | 'opens' | 'solHome'> {
  const tokens: ExpectedHome['tokens'] = [];
  const closes: ExpectedHome['closes'] = [];
  const opens: ExpectedHome['opens'] = [];
  let solHome = 0n;
  for (const effect of effects) {
    if (effect.kind === 'move_token') {
      tokens.push({ mint: effect.mint, amount: effect.amount, from: effect.from, to: effect.to });
    } else if (effect.kind === 'open_token_account') {
      const rentLamports = openingCost(svm, before.get(effect.account) ?? null);
      opens.push({ account: effect.account, mint: effect.mint, rentLamports });
    } else if (effect.kind === 'close_token_account') {
      closes.push({ account: effect.account, mint: effect.mint });
    } else if (effect.kind === 'unwrap_sol') {
      closes.push({ account: effect.account, mint: WSOL });
    } else if (effect.kind === 'move_sol' && effect.from === wallet) {
      solHome = effect.lamports;
    }
  }
  return { tokens, closes, opens, solHome };
}

export function expectedHome(
  svm: LiteSVM,
  main: Address,
  config: Address,
  wallet: Address,
  effects: readonly PlannedEffect[],
  before: ReadonlyMap<Address, RawAccount | null>,
): ExpectedHome {
  return {
    kind: 'home',
    main,
    config,
    wallet,
    maxPriorityFeeLamports: PRIORITY_FEE,
    rentExemptMinimum: svm.minimumBalanceForRentExemption(0n),
    ...homeParts(svm, wallet, effects, before),
  };
}

export function expectedPacked(
  svm: LiteSVM,
  main: Address,
  config: Address,
  wallet: Address,
  rentClaimer: Address,
  effects: readonly PlannedEffect[],
  before: ReadonlyMap<Address, RawAccount | null>,
): ExpectedStopAndHome {
  return {
    kind: 'stop_and_home',
    main,
    config,
    wallet,
    rentClaimer,
    maxPriorityFeeLamports: PRIORITY_FEE,
    rentExemptMinimum: svm.minimumBalanceForRentExemption(0n),
    ...homeParts(svm, wallet, effects, before),
  };
}

/** Roles an `add_role` effect in this transaction adds. Cumulative flags are the caller's. */
export function rolesAdded(effects: readonly PlannedEffect[]): { trade: boolean; pay: boolean } {
  return {
    trade: effects.some((effect) => effect.kind === 'add_role' && effect.role === 'trade'),
    pay: effects.some((effect) => effect.kind === 'add_role' && effect.role === 'pay'),
  };
}

export async function allowanceAccounts(wallet: Address): Promise<Address[]> {
  return [
    wallet,
    await findAllowanceTokenAccount(wallet, WSOL),
    await findAllowanceTokenAccount(wallet, USDC),
    await findAllowanceTokenAccount(wallet, USDT),
  ];
}
