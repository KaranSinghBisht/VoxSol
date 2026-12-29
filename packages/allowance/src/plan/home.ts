// Move AI funds home: one main-wallet transaction in which the root, through
// Swig's SignV2, moves every token back to the main wallet's own token
// accounts (opened first if missing, paid by the main wallet), closes the
// allowance's token accounts so their rent comes home too (when asked:
// closing them ends trading until they are opened again), unwraps SOL by
// closing the wrapped-SOL account to the main wallet, and sends the wallet
// address's SOL home down to its rent-exempt minimum. Balances come from the
// caller's own reads: this module touches no network. What stays, and why,
// is the plan's last effect (`left_behind`), so the screen can say it.

import { createNoopSigner, type Address, type Instruction } from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';
import {
  findAssociatedTokenPda,
  getCloseAccountInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token';
import * as z from 'zod';

import { getSignInstruction } from '../instructions/sign';
import { WRAPPED_SOL_MINT } from '../presets';
import { findAllowanceTokenAccount, findSwigWalletAddress } from '../program';
import { planTransaction, type Segment } from './message';
import {
  AddressSchema,
  ComputeBudgetSchema,
  DecimalsSchema,
  distinct,
  parseInput,
  QuantitySchema,
} from './schema';
import { packStopAndHome, parseStop, type StopInput } from './stop';
import {
  refused,
  type LeftBehind,
  type PlannedEffect,
  type PlannedTransaction,
  type PlanResult,
} from './types';

const HomeInputSchema = z.object({
  config: AddressSchema,
  main: AddressSchema,
  /** Every token account the allowance's wallet address owns (not wrapped SOL), with its balance, 0 if empty. */
  tokens: z
    .array(z.object({ mint: AddressSchema, decimals: DecimalsSchema, amount: QuantitySchema }))
    .max(6)
    .refine((tokens) => distinct(tokens.map((t) => t.mint))),
  /** Close the wrapped-SOL account to the main wallet (its SOL and its rent go home). */
  unwrapSol: z.boolean(),
  /** Close the listed token accounts once empty, their rent to the main wallet. Ends trading. */
  closeTokenAccounts: z.boolean(),
  /** The wallet address's own SOL, and the rent-exempt minimum for an empty account, both read by the caller. */
  walletLamports: QuantitySchema,
  rentExemptMinimum: QuantitySchema,
  computeBudget: ComputeBudgetSchema,
});

export type HomeInput = z.input<typeof HomeInputSchema>;
type Home = z.output<typeof HomeInputSchema>;

interface Moves {
  readonly outer: Instruction[];
  readonly inner: Instruction[];
  readonly effects: PlannedEffect[];
}

async function moveToken(home: Home, wallet: Address, token: Home['tokens'][number], moves: Moves) {
  const { mint, decimals, amount } = token;
  const main = home.main;
  const [to] = await findAssociatedTokenPda({
    owner: main,
    mint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const from = await findAllowanceTokenAccount(wallet, mint);
  const payer = createNoopSigner(main);
  moves.outer.push(
    getCreateAssociatedTokenIdempotentInstruction({ payer, ata: to, owner: main, mint }),
  );
  moves.inner.push(
    getTransferCheckedInstruction({
      source: from,
      mint,
      destination: to,
      authority: wallet,
      amount,
      decimals,
    }),
  );
  moves.effects.push({ kind: 'open_token_account', owner: main, mint, account: to });
  moves.effects.push({ kind: 'move_token', mint, from, to, amount });
}

async function tokenMoves(home: Home, wallet: Address, moves: Moves): Promise<void> {
  for (const token of home.tokens) {
    if (token.mint === WRAPPED_SOL_MINT) {
      continue;
    }
    if (token.amount > 0n) {
      await moveToken(home, wallet, token, moves);
    }
    if (home.closeTokenAccounts) {
      const account = await findAllowanceTokenAccount(wallet, token.mint);
      moves.inner.push(
        getCloseAccountInstruction({ account, destination: home.main, owner: wallet }),
      );
      moves.effects.push({
        kind: 'close_token_account',
        account,
        mint: token.mint,
        rentTo: home.main,
      });
    }
  }
}

/** What stays behind after the move, and why: always the Swig account and the wallet's minimum. */
async function leftBehind(home: Home, wallet: Address): Promise<LeftBehind[]> {
  const items: LeftBehind[] = [
    { what: 'swig_account', account: home.config, reason: 'kept_for_the_allowance' },
    { what: 'wallet_minimum', account: wallet, reason: 'rent_exempt_minimum' },
  ];
  const kept = home.closeTokenAccounts
    ? []
    : home.tokens.filter((t) => t.mint !== WRAPPED_SOL_MINT);
  for (const { mint } of kept) {
    const account = await findAllowanceTokenAccount(wallet, mint);
    items.push({ what: 'token_account', account, mint, reason: 'kept_open' });
  }
  if (!home.unwrapSol) {
    items.push({ what: 'wrapped_sol', reason: 'not_asked' });
  }
  items.push({ what: 'unlisted_tokens', owner: wallet, reason: 'not_listed' });
  return items;
}

async function solMoves(home: Home, wallet: Address, moves: Moves): Promise<void> {
  if (home.unwrapSol) {
    const account = await findAllowanceTokenAccount(wallet, WRAPPED_SOL_MINT);
    moves.inner.push(
      getCloseAccountInstruction({ account, destination: home.main, owner: wallet }),
    );
    moves.effects.push({ kind: 'unwrap_sol', account, to: home.main });
  }
  const lamports = home.walletLamports - home.rentExemptMinimum;
  if (lamports > 0n) {
    const source = createNoopSigner(wallet);
    moves.inner.push(
      getTransferSolInstruction({ source, destination: home.main, amount: lamports }),
    );
    moves.effects.push({ kind: 'move_sol', from: wallet, to: home.main, lamports });
  }
}

async function homeSegment(home: Home): Promise<Segment | null> {
  const wallet = await findSwigWalletAddress(home.config);
  const moves: Moves = { outer: [], inner: [], effects: [] };
  await tokenMoves(home, wallet, moves);
  await solMoves(home, wallet, moves);
  if (moves.inner.length === 0) {
    return null;
  }
  moves.effects.push({ kind: 'left_behind', items: await leftBehind(home, wallet) });
  const sign = getSignInstruction({
    swig: home.config,
    wallet,
    roleId: 0,
    authority: home.main,
    inner: moves.inner,
  });
  return { instructions: [...moves.outer, sign], effects: moves.effects };
}

/** One main-wallet transaction that brings everything in the allowance home. */
export async function planMoveHome(input: HomeInput): Promise<PlanResult<PlannedTransaction>> {
  const parsed = parseInput(HomeInputSchema, input);
  if (!parsed.ok) {
    return parsed;
  }
  const home = parsed.value;
  const segment = await homeSegment(home);
  if (segment === null) {
    return refused('nothing_to_do');
  }
  const signer = { kind: 'main' as const, address: home.main };
  return planTransaction({ signer, computeBudget: home.computeBudget, ...segment });
}

export interface StopAndHomeInput {
  readonly stop: StopInput;
  readonly home: HomeInput;
}

/**
 * Stop AI by the root, then Move AI funds home: one transaction where the
 * two fit (the beta configuration does), otherwise two, the stop first.
 * Both must name the same allowance and the same main wallet.
 */
export async function planStopAndHome(
  input: StopAndHomeInput,
): Promise<PlanResult<PlannedTransaction[]>> {
  const stop = parseStop(input.stop);
  const home = parseInput(HomeInputSchema, input.home);
  if (!stop.ok || !home.ok) {
    return refused('invalid_input');
  }
  const sameAllowance =
    stop.value.config === home.value.config && stop.value.key === home.value.main;
  if (!sameAllowance) {
    return refused('invalid_input');
  }
  // With nothing to move, this is Stop AI alone.
  return packStopAndHome(stop.value, await homeSegment(home.value));
}
