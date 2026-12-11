import { getTokenSize } from '@solana-program/token';
import type { Address } from '@solana/kit';
import {
  WRAPPED_SOL_MINT,
  decodeSwigState,
  findSwigWalletAddress,
  type ExpectedRootLedger,
  type PlannedEffect,
} from '@voxsol/allowance';
import { accountState, isUnopened, type RawAccount } from '@voxsol/solana/observe';
import { PASSKEY_PRIORITY_FEE, type ExitOperation } from './constants';
import type { ExitFacts, AllowanceChain } from './types';

type RentChain = Pick<AllowanceChain, 'getMinimumBalanceForRentExemption'>;

export type NamedClaimer =
  | { readonly ok: true; readonly address: Address }
  | { readonly ok: false; readonly code: 'invalid_expected' };

/** The claimer written on the account. Nobody named means the session, who pays the fee. */
export function claimerOf(config: Uint8Array, session: Address): NamedClaimer {
  try {
    return { ok: true, address: decodeSwigState(config).rentClaimer ?? session };
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) {
      return { ok: false, code: 'invalid_expected' };
    }
    throw error;
  }
}

async function rentOf(chain: RentChain, dataLength: number): Promise<bigint | null> {
  const rent = await chain.getMinimumBalanceForRentExemption(dataLength);
  return rent.ok ? rent.value : null;
}

/**
 * An address that holds only lamports is not open yet. Anyone can send one
 * lamport to a wallet's token address. The rent due is the rent-exempt
 * minimum less what already sits there, and never below zero.
 */
function rentDue(existing: RawAccount | null, exempt: bigint): bigint {
  if (!isUnopened(accountState(existing))) return 0n;
  const sitting = existing?.lamports ?? 0n;
  const due = exempt - sitting;
  return due > 0n ? due : 0n;
}

async function openRents(
  effects: readonly PlannedEffect[],
  before: ReadonlyMap<Address, RawAccount | null>,
  chain: RentChain,
): Promise<{ account: Address; mint: Address; rentLamports: bigint }[] | null> {
  const opens: { account: Address; mint: Address; rentLamports: bigint }[] = [];
  let tokenRent: bigint | null = null;
  for (const effect of effects) {
    if (effect.kind !== 'open_token_account') continue;
    const existing = before.get(effect.account) ?? null;
    tokenRent ??= await rentOf(chain, getTokenSize());
    if (tokenRent === null) return null;
    opens.push({
      account: effect.account,
      mint: effect.mint,
      rentLamports: rentDue(existing, tokenRent),
    });
  }
  return opens;
}

function homeMoney(
  effects: readonly PlannedEffect[],
  wallet: Address,
  opens: { account: Address; mint: Address; rentLamports: bigint }[],
) {
  const moved: { mint: Address; amount: bigint; from: Address; to: Address }[] = [];
  const closes: { account: Address; mint: Address }[] = [];
  let solHome = 0n;
  for (const effect of effects) {
    if (effect.kind === 'move_token') {
      moved.push({ mint: effect.mint, amount: effect.amount, from: effect.from, to: effect.to });
    } else if (effect.kind === 'close_token_account') {
      closes.push({ account: effect.account, mint: effect.mint });
    } else if (effect.kind === 'unwrap_sol') {
      closes.push({ account: effect.account, mint: WRAPPED_SOL_MINT });
    } else if (effect.kind === 'move_sol' && effect.from === wallet) {
      solHome = effect.lamports;
    }
  }
  return { tokens: moved, closes, opens, solHome };
}

async function walletRent(
  chain: RentChain,
  before: ReadonlyMap<Address, RawAccount | null>,
  wallet: Address,
): Promise<bigint | null> {
  const account = before.get(wallet) ?? null;
  return rentOf(chain, account === null ? 0 : account.data.length);
}

/** Rents come from the chain, for the account sizes in the snapshot. Not from the caller's figures. */
export async function expectedLedger(
  facts: ExitFacts,
  operation: ExitOperation,
  effects: readonly PlannedEffect[],
  before: ReadonlyMap<Address, RawAccount | null>,
  configBefore: Uint8Array,
  chain: RentChain,
): Promise<ExpectedRootLedger | 'chain_unavailable' | 'invalid_expected'> {
  const named = claimerOf(configBefore, facts.session);
  if (!named.ok) return named.code;
  const rentClaimer = named.address;
  const wallet = await findSwigWalletAddress(facts.account.config);
  const common = {
    main: facts.session,
    config: facts.account.config,
    wallet,
    maxPriorityFeeLamports: PASSKEY_PRIORITY_FEE,
  };
  if (operation === 'stop') return { kind: 'stop', ...common, rentClaimer };
  const rentExemptMinimum = await walletRent(chain, before, wallet);
  const opens = await openRents(effects, before, chain);
  if (rentExemptMinimum === null || opens === null) return 'chain_unavailable';
  const money = homeMoney(effects, wallet, opens);
  if (operation === 'move_home') return { kind: 'home', ...common, rentExemptMinimum, ...money };
  return { kind: 'stop_and_home', ...common, rentClaimer, rentExemptMinimum, ...money };
}
