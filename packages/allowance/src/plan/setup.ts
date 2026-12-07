// planSetup: the allowance as README "Recommendation" describes it, signed and
// paid by the main wallet. The first transaction creates the Swig with the
// main wallet as root, sets the main wallet as rent claimer (once, forever),
// opens the allowance's token accounts, wraps SOL, moves tokens in and funds
// the device key's fee float. Then the trade role, then the pay role. Each
// role joins the transaction before it when the two fit in 1,232 bytes, so
// small configurations take one or two transactions and the beta
// configuration (3 tokens, 6 contact entries) takes three.
//
// Role ids: the root is 0, the trade role 1, the pay role 2, as long as the
// transactions land in order. If one fails, stop: read the chain and use
// matchesPreset, which finds the roles by what they hold, not by id.

import { createNoopSigner, type Address, type Instruction } from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getSyncNativeInstruction,
  getTransferCheckedInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token';

import { getCreateSwigInstruction } from '../instructions/create';
import { getSetRentClaimerInstruction } from '../instructions/rent-claimer';
import { getAddRoleInstruction } from '../instructions/roles';
import {
  payRoleActions,
  tradeRoleActions,
  WRAPPED_SOL_MINT,
  type AllowancePreset,
} from '../presets';
import { findAllowanceTokenAccount, type SwigAccounts } from '../program';
import { packSegments, type Segment } from './message';
import { checkSetupInput, type CheckedSetup, type SetupInput } from './setup-input';
import { planned, type PlannedEffect, type PlannedTransaction, type PlanResult } from './types';

export type { SetupInput } from './setup-input';

export interface SetupPlan {
  readonly accounts: SwigAccounts;
  readonly transactions: readonly PlannedTransaction[];
  /** What was set up, to store and compare with the chain later (matchesPreset). */
  readonly preset: AllowancePreset;
  /** The ids the roles get when the transactions land in order. */
  readonly roleIds: { readonly trade: number; readonly pay: number | null };
}

const TRADE_ROLE_ID = 1;
const PAY_ROLE_ID = 2;

async function openAccounts(setup: CheckedSetup, wallet: Address): Promise<Segment> {
  const payer = createNoopSigner(setup.input.main);
  const instructions: Instruction[] = [];
  const effects: PlannedEffect[] = [];
  for (const mint of setup.input.mints) {
    const account = await findAllowanceTokenAccount(wallet, mint);
    instructions.push(
      getCreateAssociatedTokenIdempotentInstruction({ payer, ata: account, owner: wallet, mint }),
    );
    effects.push({ kind: 'open_token_account', owner: wallet, mint, account });
  }
  return { instructions, effects };
}

async function wrapSol(setup: CheckedSetup, wallet: Address): Promise<Segment> {
  const lamports = setup.input.funding.wrapLamports;
  if (lamports === 0n) {
    return { instructions: [], effects: [] };
  }
  const account = await findAllowanceTokenAccount(wallet, WRAPPED_SOL_MINT);
  const source = createNoopSigner(setup.input.main);
  return {
    instructions: [
      getTransferSolInstruction({ source, destination: account, amount: lamports }),
      getSyncNativeInstruction({ account }),
    ],
    effects: [{ kind: 'wrap_sol', account, lamports }],
  };
}

async function moveTokens(setup: CheckedSetup, wallet: Address): Promise<Segment> {
  const main = setup.input.main;
  const instructions: Instruction[] = [];
  const effects: PlannedEffect[] = [];
  for (const { mint, decimals, amount } of setup.input.funding.tokens) {
    const tokenProgram = TOKEN_PROGRAM_ADDRESS;
    const [source] = await findAssociatedTokenPda({ owner: main, mint, tokenProgram });
    const destination = await findAllowanceTokenAccount(wallet, mint);
    const authority = createNoopSigner(main);
    instructions.push(
      getTransferCheckedInstruction({ source, mint, destination, authority, amount, decimals }),
    );
    effects.push({ kind: 'move_token', mint, from: source, to: destination, amount });
  }
  return { instructions, effects };
}

function fundFloat(setup: CheckedSetup): Segment {
  const { main, device } = setup.input;
  const lamports = setup.input.funding.deviceFloatLamports;
  if (lamports === 0n) {
    return { instructions: [], effects: [] };
  }
  const source = createNoopSigner(main);
  return {
    instructions: [getTransferSolInstruction({ source, destination: device, amount: lamports })],
    effects: [{ kind: 'move_sol', from: main, to: device, lamports }],
  };
}

async function core(setup: CheckedSetup): Promise<[SwigAccounts, Segment]> {
  const main = setup.input.main;
  const created = await getCreateSwigInstruction({ payer: main, id: setup.input.id, root: main });
  const { config, wallet } = created.accounts;
  const claimer = getSetRentClaimerInstruction({
    swig: config,
    payer: main,
    actingRoleId: 0,
    actingAuthority: main,
    rentClaimer: main,
  });
  const head: Segment = {
    instructions: [created.instruction, claimer],
    effects: [
      { kind: 'create_allowance', config, wallet, root: main },
      { kind: 'set_rent_claimer', claimer: main },
    ],
  };
  const parts = [
    head,
    await openAccounts(setup, wallet),
    await wrapSol(setup, wallet),
    await moveTokens(setup, wallet),
    fundFloat(setup),
  ];
  return [
    created.accounts,
    {
      instructions: parts.flatMap((p) => p.instructions),
      effects: parts.flatMap((p) => p.effects),
    },
  ];
}

async function roleSegments(setup: CheckedSetup, config: Address): Promise<Segment[]> {
  const { main, device } = setup.input;
  const add = (
    roleId: number,
    role: 'trade' | 'pay',
    actions: ReturnType<typeof tradeRoleActions>,
  ): Segment => ({
    instructions: [
      getAddRoleInstruction({
        swig: config,
        payer: main,
        actingRoleId: 0,
        actingAuthority: main,
        authority: device,
        actions,
      }),
    ],
    effects: [{ kind: 'add_role', roleId, role, key: device, actions }],
  });
  const { trade, pay } = setup.preset;
  const segments = [add(TRADE_ROLE_ID, 'trade', tradeRoleActions(trade))];
  if (pay !== null) {
    segments.push(add(PAY_ROLE_ID, 'pay', await payRoleActions(pay)));
  }
  return segments;
}

/** The allowance's setup, in as few main-wallet transactions as fit. */
export async function planSetup(raw: SetupInput): Promise<PlanResult<SetupPlan>> {
  const checked = checkSetupInput(raw);
  if (!checked.ok) {
    return checked;
  }
  const setup = checked.value;
  const [accounts, head] = await core(setup);
  const signer = { kind: 'main' as const, address: setup.input.main };
  const packed = packSegments({ signer, computeBudget: setup.input.computeBudget }, [
    head,
    ...(await roleSegments(setup, accounts.config)),
  ]);
  if (!packed.ok) {
    return packed;
  }
  return planned({
    accounts,
    transactions: packed.value,
    preset: setup.preset,
    roleIds: { trade: TRADE_ROLE_ID, pay: setup.preset.pay === null ? null : PAY_ROLE_ID },
  });
}
