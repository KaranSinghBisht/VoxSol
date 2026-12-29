// planPay: one TransferChecked from the allowance's own token account to a
// signed contact's associated token account (derived from the contact's
// wallet, never taken as input), run through the pay role, signed and paid
// for by the device key. TransferChecked (not Transfer) names the mint and
// its decimals, so the browser's check can bind both; Swig counts it like a
// Transfer against the contact's cap (README, pay-role.test.ts).

import { getTransferCheckedInstruction } from '@solana-program/token';
import * as z from 'zod';

import { getSignInstruction } from '../instructions/sign';
import {
  findAllowanceTokenAccount,
  findAssociatedTokenAccount,
  findSwigWalletAddress,
} from '../program';
import { planTransaction } from './message';
import {
  AddressSchema,
  AmountSchema,
  ComputeBudgetSchema,
  DecimalsSchema,
  parseInput,
  RoleIdSchema,
} from './schema';
import { type PlannedTransaction, type PlanResult } from './types';

const PayInputSchema = z.strictObject({
  config: AddressSchema,
  device: AddressSchema,
  roleId: RoleIdSchema.min(1),
  mint: AddressSchema,
  decimals: DecimalsSchema,
  /** The contact's wallet, from the signed contact book. Its token account is derived. */
  contact: AddressSchema,
  amount: AmountSchema,
  computeBudget: ComputeBudgetSchema,
});

export type PayInput = z.input<typeof PayInputSchema>;

/** A payment to a signed contact through the pay role. */
export async function planPay(input: PayInput): Promise<PlanResult<PlannedTransaction>> {
  const parsed = parseInput(PayInputSchema, input);
  if (!parsed.ok) {
    return parsed;
  }
  const { config, device, roleId, mint, decimals, contact, amount, computeBudget } = parsed.value;
  const wallet = await findSwigWalletAddress(config);
  const to = await findAssociatedTokenAccount(contact, mint);
  const source = await findAllowanceTokenAccount(wallet, mint);
  const transfer = getTransferCheckedInstruction({
    source,
    mint,
    destination: to,
    authority: wallet,
    amount,
    decimals,
  });
  const sign = getSignInstruction({
    swig: config,
    wallet,
    roleId,
    authority: device,
    inner: [transfer],
  });
  return planTransaction({
    signer: { kind: 'device', address: device },
    computeBudget,
    instructions: [sign],
    effects: [{ kind: 'pay', roleId, mint, amount, contact, to }],
  });
}
