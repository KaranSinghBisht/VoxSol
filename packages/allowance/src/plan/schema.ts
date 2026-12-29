// The checks every plan input passes before anything is built. Amounts are
// bigints in base units or lamports, never JavaScript numbers; addresses are
// checked as base58 that decodes to 32 bytes. A failure is the refusal
// `invalid_input`, never an exception.

import { isAddress, type Address } from '@solana/kit';
import * as z from 'zod';

import { MAX_COMPUTE_UNIT_LIMIT } from './message';
import { planned, refused, type PlanResult } from './types';

export const U64_MAX = (1n << 64n) - 1n;
const U32_MAX = 0xffff_ffff;

export const AddressSchema = z.custom<Address>(
  (value) => typeof value === 'string' && isAddress(value),
);

/** A positive amount in base units, at most u64. */
export const AmountSchema = z.bigint().positive().max(U64_MAX);

/** Lamports or base units that may be zero. */
export const QuantitySchema = z.bigint().nonnegative().max(U64_MAX);

export const RoleIdSchema = z.number().int().min(0).max(U32_MAX);

export const WindowSlotsSchema = z.bigint().positive().max(U64_MAX);

export const DecimalsSchema = z.number().int().min(0).max(18);

export const ComputeBudgetSchema = z.object({
  unitLimit: z.number().int().min(1).max(MAX_COMPUTE_UNIT_LIMIT),
  unitPrice: QuantitySchema,
});

/** The rent claimer as the reader reports it: an address, or null when none is set. */
export const RentClaimerSchema = AddressSchema.nullable();

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): PlanResult<T> {
  const parsed = schema.safeParse(input);
  return parsed.success ? planned(parsed.data) : refused('invalid_input');
}

/** True when no value appears twice. */
export function distinct(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}
