import { getTokenSize } from '@solana-program/token';
import type { Address } from '@solana/kit';
import {
  WRAPPED_SOL_MINT,
  type ExpectedSetup,
  type PlannedEffect,
  type PlannedTransaction,
  type SetupInput,
} from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import { PASSKEY_PRIORITY_FEE } from './constants';
import { openingLamports, wrappedSurplus } from './setup-rent';
import type { AllowanceChain } from './types';

type RentChain = Pick<AllowanceChain, 'getMinimumBalanceForRentExemption'>;
type Accounts = ReadonlyMap<Address, RawAccount | null>;

async function rentTable(
  chain: RentChain,
  lengths: readonly number[],
): Promise<Map<number, bigint> | null> {
  const table = new Map<number, bigint>();
  for (const length of lengths) {
    if (table.has(length)) continue;
    const rent = await chain.getMinimumBalanceForRentExemption(length);
    if (!rent.ok) return null;
    table.set(length, rent.value);
  }
  return table;
}

function held(account: RawAccount | null, table: Map<number, bigint>): bigint | null {
  if (account === null) return 0n;
  const rent = table.get(account.data.length);
  return rent === undefined ? null : rent;
}

/** New rent minus rent already held. Null when either length was not priced. */
function gainOf(
  after: RawAccount | null,
  before: RawAccount | null,
  table: Map<number, bigint>,
): bigint | null {
  if (after === null) return null;
  const next = table.get(after.data.length);
  const prior = held(before, table);
  if (next === undefined || prior === null) return null;
  return next - prior;
}

function lengthsOf(
  effects: readonly PlannedEffect[],
  before: Accounts,
  after: Accounts,
  config: Address,
  wallet: Address,
): number[] | null {
  const configAfter = after.get(config) ?? null;
  if (configAfter === null) return null;
  const lengths = [configAfter.data.length, getTokenSize()];
  const configBefore = before.get(config) ?? null;
  if (configBefore !== null) lengths.push(configBefore.data.length);
  if (!effects.some((effect) => effect.kind === 'create_allowance')) return lengths;
  const walletAfter = after.get(wallet) ?? null;
  if (walletAfter === null) return null;
  lengths.push(walletAfter.data.length);
  const walletBefore = before.get(wallet) ?? null;
  if (walletBefore !== null) lengths.push(walletBefore.data.length);
  return lengths;
}

function add(gains: Map<Address, bigint>, address: Address, amount: bigint): void {
  gains.set(address, (gains.get(address) ?? 0n) + amount);
}

function applyOne(
  effect: PlannedEffect,
  gains: Map<Address, bigint>,
  before: Accounts,
  after: Accounts,
  table: Map<number, bigint>,
  wallet: Address,
  tokenRent: bigint,
): boolean {
  if (effect.kind === 'create_allowance') {
    const gain = gainOf(after.get(wallet) ?? null, before.get(wallet) ?? null, table);
    if (gain === null) return false;
    if (gain > 0n) add(gains, wallet, gain);
    return true;
  }
  if (effect.kind === 'open_token_account') {
    add(gains, effect.account, openingLamports(before.get(effect.account) ?? null, tokenRent));
    return true;
  }
  if (effect.kind === 'wrap_sol') {
    add(gains, effect.account, effect.lamports);
    return true;
  }
  if (effect.kind === 'move_sol') add(gains, effect.to, effect.lamports);
  return true;
}

function applyEffects(
  effects: readonly PlannedEffect[],
  before: Accounts,
  after: Accounts,
  table: Map<number, bigint>,
  config: Address,
  wallet: Address,
  tokenRent: bigint,
): Map<Address, bigint> | null {
  const gains = new Map<Address, bigint>();
  const configGain = gainOf(after.get(config) ?? null, before.get(config) ?? null, table);
  if (configGain === null) return null;
  if (configGain > 0n) gains.set(config, configGain);
  for (const effect of effects) {
    const applied = applyOne(effect, gains, before, after, table, wallet, tokenRent);
    if (!applied) return null;
  }
  return gains;
}

function credits(
  effects: readonly PlannedEffect[],
  before: Accounts,
  tokenRent: bigint,
): ExpectedSetup['tokens'] {
  const tokens: ExpectedSetup['tokens'] = [];
  for (const effect of effects) {
    if (effect.kind === 'wrap_sol') {
      const surplus = wrappedSurplus(before.get(effect.account) ?? null, tokenRent);
      tokens.push({
        mint: WRAPPED_SOL_MINT,
        amount: effect.lamports + surplus,
        to: effect.account,
        from: null,
      });
    } else if (effect.kind === 'move_token') {
      tokens.push({ mint: effect.mint, amount: effect.amount, to: effect.to, from: effect.from });
    }
  }
  return tokens;
}

function createdOf(effects: readonly PlannedEffect[]): ExpectedSetup['createdTokenAccounts'] {
  const accounts: ExpectedSetup['createdTokenAccounts'] = [];
  for (const effect of effects) {
    if (effect.kind !== 'open_token_account') continue;
    accounts.push({ account: effect.account, mint: effect.mint, owner: effect.owner });
  }
  return accounts;
}

/**
 * What the plan's effects say this step moves, with rents from the chain.
 * A wrapped-SOL credit includes lamports that were already at that address,
 * beyond the rent, because opening the account wraps them too.
 * A created token account is listed even when its gain is zero.
 */
export async function expectedSetupStep(input: {
  readonly planned: PlannedTransaction;
  readonly setup: SetupInput;
  readonly config: Address;
  readonly wallet: Address;
  readonly before: Accounts;
  readonly after: Accounts;
  readonly chain: RentChain;
}): Promise<ExpectedSetup | null> {
  const { planned, before, after, config, wallet } = input;
  const lengths = lengthsOf(planned.effects, before, after, config, wallet);
  if (lengths === null) return null;
  const table = await rentTable(input.chain, lengths);
  const tokenRent = table?.get(getTokenSize());
  if (table === null || tokenRent === undefined) return null;
  const gains = applyEffects(planned.effects, before, after, table, config, wallet, tokenRent);
  if (gains === null) return null;
  return {
    kind: 'setup',
    main: input.setup.main,
    config,
    wallet,
    device: input.setup.device,
    maxPriorityFeeLamports: PASSKEY_PRIORITY_FEE,
    id: input.setup.id,
    lamportGains: [...gains].map(([address, lamports]) => ({ address, lamports })),
    tokens: credits(planned.effects, before, tokenRent),
    createdTokenAccounts: createdOf(planned.effects),
  };
}
