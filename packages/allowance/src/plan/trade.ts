// planTrade: a Jupiter /build swap run through the trade role. Only the swap
// instruction goes inside SignV2; the compute budget is the caller's, outside
// it. The conditions from README ("Can a Jupiter /build swap be wrapped?"):
// /build with wrapAndUnwrapSol=false, so there is no cleanup; the only
// setup Jupiter may return is opening one of the allowance's own token
// accounts again, which is dropped (an idempotent create the wallet address
// would have to pay for, which its roles cannot). That may be the account of
// a third token the route passes through, such as USDC between USDT and SOL.
// The allowance already has its three tokens' accounts; through any other,
// the swap finds no account and fails its simulation. And nothing else. The
// device key signs and pays the fee. Lookup tables from /build keep the
// transaction small.
//
// This builds; it does not judge. The browser's check
// (checkAllowanceTransaction) decides whether the swap is the approved one.

import {
  AccountRole,
  type Address,
  type AddressesByLookupTableAddress,
  type Instruction,
} from '@solana/kit';
import * as z from 'zod';

import { getSignInstruction } from '../instructions/sign';
import { JUPITER_PROGRAM_ADDRESS } from '../presets';
import { findAllowanceTokenAccount, findSwigWalletAddress } from '../program';
import { planTransaction } from './message';
import {
  AddressSchema,
  AmountSchema,
  ComputeBudgetSchema,
  parseInput,
  QuantitySchema,
  RoleIdSchema,
} from './schema';
import { refused, type PlannedTransaction, type PlanRefusalCode, type PlanResult } from './types';

const ASSOCIATED_TOKEN_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL' as Address;

/** The most accounts a route may list, some of them more than once. */
const MOST_ROUTE_ACCOUNTS = 64;

/**
 * What to ask /build for (`maxAccounts`), so that its route fits. Jupiter
 * takes the number as a rough guide: asked for 64 or nothing it lists up to
 * 99, for 44 up to 77, and for 34 up to 49, within 0.06% of the best price
 * (measured on 11 Dec 2026, all six beta pairs but one).
 */
export const TRADE_MAX_ACCOUNTS = 34;

/**
 * Exchanges to leave out of /build (`excludeDexes`). HumidiFi gives no
 * price to a call that comes through another program ("replay: unsigned" in
 * its log), so a trade through it always fails. BisonFi and ZeroFi can't be
 * run on a fork at all, so nothing says whether they are the same. A trade
 * that fails costs only a refusal, and leaving the three out about 0.1% of
 * the price (11 Dec 2026, live/trade.live.ts).
 */
export const TRADE_EXCLUDED_DEXES = ['HumidiFi', 'BisonFi', 'ZeroFi'] as const;

/** An instruction as the Jupiter client in @voxsol/solana returns it (BuildInstruction). */
const BuildInstructionSchema = z.object({
  programAddress: AddressSchema,
  accounts: z
    .array(z.object({ address: AddressSchema, isSigner: z.boolean(), isWritable: z.boolean() }))
    .max(MOST_ROUTE_ACCOUNTS),
  data: z.custom<Uint8Array>((data) => data instanceof Uint8Array),
});

type BuildInstruction = z.output<typeof BuildInstructionSchema>;

const TradeInputSchema = z.strictObject({
  config: AddressSchema,
  device: AddressSchema,
  roleId: RoleIdSchema.min(1),
  /** What /build quoted, for the plan's effect. The check verifies the instruction itself. */
  quote: z.object({
    inputMint: AddressSchema,
    outputMint: AddressSchema,
    inAmount: AmountSchema,
    minOutAmount: QuantitySchema,
  }),
  /** `Build.instructions` from @voxsol/solana's Jupiter client (its compute budget is not used). */
  instructions: z.object({
    setup: z.array(BuildInstructionSchema).max(8),
    swap: BuildInstructionSchema,
    cleanup: BuildInstructionSchema.nullable(),
    other: z.array(BuildInstructionSchema).max(8),
  }),
  /** `Build.addressLookupTables`: table address to the addresses it holds. */
  addressLookupTables: z.record(z.string(), z.array(AddressSchema).max(256)),
  computeBudget: ComputeBudgetSchema,
});

export type TradeInput = z.input<typeof TradeInputSchema>;
type Trade = z.output<typeof TradeInputSchema>;

/** Is this setup instruction an idempotent create of one of the allowance's own token accounts? */
async function opensOwnAccount(ix: BuildInstruction, wallet: Address): Promise<boolean> {
  const [, account, owner, mint] = ix.accounts.map((a) => a.address);
  const isCreate =
    ix.programAddress === ASSOCIATED_TOKEN_PROGRAM &&
    ix.data.length === 1 &&
    ix.data[0] === 1 &&
    ix.accounts.length === 6;
  if (!isCreate || owner !== wallet || mint === undefined) return false;
  return account === (await findAllowanceTokenAccount(wallet, mint));
}

function role(account: BuildInstruction['accounts'][number]): AccountRole {
  if (account.isSigner) {
    return account.isWritable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER;
  }
  return account.isWritable ? AccountRole.WRITABLE : AccountRole.READONLY;
}

function toInstruction(ix: BuildInstruction): Instruction {
  return {
    programAddress: ix.programAddress,
    accounts: ix.accounts.map((account) => ({ address: account.address, role: role(account) })),
    data: ix.data,
  };
}

function tables(raw: Trade['addressLookupTables']): AddressesByLookupTableAddress | null {
  const out: AddressesByLookupTableAddress = {};
  for (const [at, addresses] of Object.entries(raw)) {
    const table = AddressSchema.safeParse(at);
    if (!table.success) {
      return null;
    }
    out[table.data] = addresses;
  }
  return out;
}

/** Why the build cannot be wrapped, or null if it can. */
async function checkBuild(trade: Trade, wallet: Address): Promise<PlanRefusalCode | null> {
  const { setup, swap, cleanup, other } = trade.instructions;
  for (const ix of setup) {
    if (!(await opensOwnAccount(ix, wallet))) {
      return 'setup_not_supported';
    }
  }
  if (cleanup !== null || other.length > 0) {
    return 'extra_instructions';
  }
  if (swap.programAddress !== JUPITER_PROGRAM_ADDRESS) {
    return 'wrong_swap_program';
  }
  const strangers = swap.accounts.filter((a) => a.isSigner && a.address !== wallet);
  return strangers.length > 0 ? 'unexpected_signer' : null;
}

/** The swap inside SignV2 for the trade role, signed and paid for by the device key. */
export async function planTrade(input: TradeInput): Promise<PlanResult<PlannedTransaction>> {
  const parsed = parseInput(TradeInputSchema, input);
  if (!parsed.ok) {
    return parsed;
  }
  const trade = parsed.value;
  const lookupTables = tables(trade.addressLookupTables);
  if (lookupTables === null) {
    return refused('invalid_input');
  }
  const wallet = await findSwigWalletAddress(trade.config);
  const refusal = await checkBuild(trade, wallet);
  if (refusal !== null) {
    return refused(refusal);
  }
  const sign = getSignInstruction({
    swig: trade.config,
    wallet,
    roleId: trade.roleId,
    authority: trade.device,
    inner: [toInstruction(trade.instructions.swap)],
  });
  return planTransaction({
    signer: { kind: 'device', address: trade.device },
    computeBudget: trade.computeBudget,
    instructions: [sign],
    effects: [{ kind: 'swap', roleId: trade.roleId, ...trade.quote }],
    lookupTables,
  });
}
