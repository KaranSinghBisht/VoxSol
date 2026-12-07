// planTrade: a Jupiter /build swap run through the trade role. Only the swap
// instruction goes inside SignV2; the compute budget is the caller's, outside
// it. The conditions from README ("Can a Jupiter /build swap be wrapped?"):
// /build with wrapAndUnwrapSol=false, so there is no cleanup; the
// allowance's token accounts already exist, so the only setup Jupiter may
// return is opening one of them again, which is dropped (an idempotent
// create the wallet address would have to pay for, which its roles cannot);
// and nothing else. The device key signs and pays the fee. Lookup tables
// from /build keep the transaction small.
//
// This builds; it does not judge. The browser's check
// (checkAllowanceTransaction) decides whether the swap is the approved one.

import {
  AccountRole,
  type Address,
  type AddressesByLookupTableAddress,
  type Instruction,
} from '@solana/kit';
import { z } from 'zod';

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

/** An instruction as the Jupiter client in @voxsol/solana returns it (BuildInstruction). */
const BuildInstructionSchema = z.object({
  programAddress: AddressSchema,
  accounts: z
    .array(z.object({ address: AddressSchema, isSigner: z.boolean(), isWritable: z.boolean() }))
    .max(64),
  data: z.custom<Uint8Array>((data) => data instanceof Uint8Array),
});

type BuildInstruction = z.output<typeof BuildInstructionSchema>;

const TradeInputSchema = z.object({
  config: AddressSchema,
  device: AddressSchema,
  roleId: RoleIdSchema.min(1),
  swapProgram: AddressSchema.default(JUPITER_PROGRAM_ADDRESS),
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
async function opensOwnAccount(ix: BuildInstruction, trade: Trade, wallet: Address) {
  const [, account, owner, mint] = ix.accounts.map((a) => a.address);
  const isCreate =
    ix.programAddress === ASSOCIATED_TOKEN_PROGRAM &&
    ix.data.length === 1 &&
    ix.data[0] === 1 &&
    ix.accounts.length === 6;
  const ownMint = mint === trade.quote.inputMint || mint === trade.quote.outputMint;
  if (!isCreate || owner !== wallet || mint === undefined || !ownMint) {
    return false;
  }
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
    if (!(await opensOwnAccount(ix, trade, wallet))) {
      return 'setup_not_supported';
    }
  }
  if (cleanup !== null || other.length > 0) {
    return 'extra_instructions';
  }
  if (swap.programAddress !== trade.swapProgram) {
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
