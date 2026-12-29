// What planSetup takes, checked: the two keys, the Swig id, the token
// accounts to open, the funding, each role's caps, and the budget its totals
// are sized from. Totals are never typed in: they come from sizeTotals, so
// the per-token totals of both roles add up to at most the rupee cap after a
// price rise of the headroom (README, "Keeping the whole allowance under ₹2,000").

import type { Address } from '@solana/kit';
import * as z from 'zod';

import { sizeTotals, type TokenTotal } from '../budget';
import { MAX_PAY_CONTACTS, WRAPPED_SOL_MINT, type AllowancePreset } from '../presets';
import {
  AddressSchema,
  AmountSchema,
  ComputeBudgetSchema,
  DecimalsSchema,
  distinct,
  parseInput,
  QuantitySchema,
  WindowSlotsSchema,
} from './schema';
import { planned, refused, type PlanResult } from './types';

const BudgetTokenSchema = z.object({
  mint: AddressSchema,
  decimals: DecimalsSchema,
  priceMinor: z.bigint().positive(),
  shareBps: z.number().int().min(0).max(10_000),
});

const SetupInputSchema = z.object({
  main: AddressSchema,
  device: AddressSchema,
  /** 32 random bytes from the caller: the config account's seed. */
  id: z.custom<Uint8Array>((id) => id instanceof Uint8Array && id.length === 32),
  /** The allowance's token accounts to open; wrapped SOL stands for SOL. */
  mints: z.array(AddressSchema).min(1).max(6),
  funding: z.object({
    /** Lamports to wrap into the wrapped-SOL account. */
    wrapLamports: QuantitySchema,
    /** Tokens to move from the main wallet's own token accounts. */
    tokens: z
      .array(z.object({ mint: AddressSchema, decimals: DecimalsSchema, amount: AmountSchema }))
      .max(4),
    /** Lamports for the device key's fees. */
    deviceFloatLamports: QuantitySchema,
  }),
  /** The trade role; its program is always Jupiter's, never an input. */
  trade: z.strictObject({
    windowSlots: WindowSlotsSchema,
    caps: z
      .array(z.object({ mint: AddressSchema, perWindow: AmountSchema }))
      .min(1)
      .max(6),
  }),
  /** Null until the user has signed a contact. */
  pay: z
    .object({
      windowSlots: WindowSlotsSchema,
      recipients: z
        .array(
          // The contact's wallet only: its token account is derived, and an
          // object naming one (or anything else) is refused, not ignored.
          z.strictObject({ owner: AddressSchema, mint: AddressSchema, perWindow: AmountSchema }),
        )
        .min(1)
        .max(MAX_PAY_CONTACTS * 4),
    })
    .nullable(),
  /** The rupee cap, the price headroom, and each role's tokens with prices and shares. */
  budget: z.object({
    capMinor: z.bigint().positive(),
    headroomBps: z.number().int().min(0).max(100_000),
    trade: z.array(BudgetTokenSchema).min(1),
    pay: z.array(BudgetTokenSchema),
  }),
  computeBudget: ComputeBudgetSchema,
});

export type SetupInput = z.input<typeof SetupInputSchema>;
type Setup = z.output<typeof SetupInputSchema>;

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return distinct(a) && distinct(b) && a.length === b.length && a.every((x) => b.includes(x));
}

/** Every mint a role or the funding uses has an account to open, and the budget covers each role. */
function consistent(input: Setup): boolean {
  const used = [
    ...input.trade.caps.map((c) => c.mint),
    ...(input.pay?.recipients.map((r) => r.mint) ?? []),
    ...input.funding.tokens.map((t) => t.mint),
    ...(input.funding.wrapLamports > 0n ? [WRAPPED_SOL_MINT] : []),
  ];
  const payMints = [...new Set(input.pay?.recipients.map((r) => r.mint) ?? [])];
  const owners = new Set(input.pay?.recipients.map((r) => r.owner) ?? []);
  return (
    input.main !== input.device &&
    distinct(input.mints) &&
    used.every((mint) => input.mints.includes(mint)) &&
    distinct(input.funding.tokens.map((t) => t.mint)) &&
    owners.size <= MAX_PAY_CONTACTS &&
    distinct(input.pay?.recipients.map((r) => `${r.owner}:${r.mint}`) ?? []) &&
    sameSet(
      input.budget.trade.map((t) => t.mint),
      input.trade.caps.map((c) => c.mint),
    ) &&
    sameSet(
      input.budget.pay.map((t) => t.mint),
      payMints,
    )
  );
}

function totals(input: Setup): PlanResult<{ trade: TokenTotal[]; pay: TokenTotal[] }> {
  const { capMinor, headroomBps } = input.budget;
  const tokens = [...input.budget.trade, ...input.budget.pay];
  let sized: TokenTotal[];
  try {
    sized = sizeTotals({ capMinor, headroomBps, tokens });
  } catch (error: unknown) {
    if (error instanceof RangeError) {
      return refused('invalid_input');
    }
    throw error;
  }
  if (sized.some((t) => t.total === 0n)) {
    return refused('invalid_input');
  }
  const split = input.budget.trade.length;
  return planned({ trade: sized.slice(0, split), pay: sized.slice(split) });
}

function totalOf(list: readonly TokenTotal[], mint: Address): bigint {
  return list.find((t) => t.mint === mint)?.total ?? 0n;
}

export interface CheckedSetup {
  readonly input: Setup;
  readonly preset: AllowancePreset;
}

/** The checked input and the preset it sets up, with every total sized from the budget. */
export function checkSetupInput(raw: SetupInput): PlanResult<CheckedSetup> {
  const parsed = parseInput(SetupInputSchema, raw);
  if (!parsed.ok) {
    return parsed;
  }
  const input = parsed.value;
  const sized = consistent(input) ? totals(input) : refused('invalid_input');
  if (!sized.ok) {
    return sized;
  }
  const { trade, pay } = sized.value;
  const preset: AllowancePreset = {
    main: input.main,
    device: input.device,
    trade: {
      windowSlots: input.trade.windowSlots,
      caps: input.trade.caps.map((c) => ({ ...c, total: totalOf(trade, c.mint) })),
    },
    pay: input.pay === null ? null : { ...input.pay, totals: pay },
  };
  return planned({ input, preset });
}
