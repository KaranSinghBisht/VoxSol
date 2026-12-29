import { isAddress, type Address } from '@solana/kit';
import * as z from 'zod';
import { MAX_EXCLUDE_NAMES } from './constants';

/** What Jupiter calls an exchange, such as "Meteora DLMM". */
export const DEX_LABEL = /^[A-Za-z0-9][A-Za-z0-9 .]{0,39}$/;

const U64 = /^(0|[1-9][0-9]{0,19})$/;
const U64_MAX = 18446744073709551615n;

function address(value: string): value is Address {
  return isAddress(value);
}

const AddressField = z.string().refine(address);

const Units = z
  .string()
  .regex(U64)
  .refine((value) => BigInt(value) <= U64_MAX);

const InstructionAccount = z.strictObject({
  address: AddressField,
  isSigner: z.boolean(),
  isWritable: z.boolean(),
});

export const RouteInstructionBody = z.strictObject({
  programAddress: AddressField,
  accounts: z.array(InstructionAccount).max(64),
  data: z.string().max(1640),
});

/**
 * A route request. A fee, a payer, or a tip is not a field: strict mode
 * answers 400, so the server cannot be asked to add one.
 */
export const RouteRequest = z.strictObject({
  inputMint: AddressField,
  outputMint: AddressField,
  amount: Units,
  taker: AddressField,
  exclude: z.array(z.string().regex(DEX_LABEL)).max(MAX_EXCLUDE_NAMES).optional(),
});
export type RouteRequest = z.infer<typeof RouteRequest>;

export const RouteBody = z.strictObject({
  inputMint: AddressField,
  outputMint: AddressField,
  inAmount: Units,
  outAmount: Units,
  minimum: Units,
  venues: z.array(z.string()).max(64),
  setup: z.array(RouteInstructionBody).max(16),
  swap: RouteInstructionBody,
  cleanup: RouteInstructionBody.nullable(),
  other: z.array(RouteInstructionBody).max(16),
  tables: z.record(z.string(), z.array(AddressField).max(256)),
});
export type RouteBody = z.infer<typeof RouteBody>;

export const ScreenRequest = z.strictObject({ address: AddressField });

export const ScreenBody = z.strictObject({
  outcome: z.enum(['clear', 'listed', 'cannot_say']),
});

/** A transaction signature: base58, the length of 64 bytes. */
const Signature = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/);

export const AnsweredRequest = z.strictObject({ signature: Signature });

export const AnsweredBody = z.strictObject({
  outcome: z.enum(['none', 'marked', 'already']),
});

const PositiveUnits = Units.refine((value) => BigInt(value) > 0n);
const Digits = z.string().regex(/^(0|[1-9][0-9]{0,19})$/);

const SolPairBody = z.strictObject({
  price: Digits,
  conf: Digits,
  portfolio: Digits,
});

export const ClaimRequest = z.strictObject({
  requestId: z.uuid(),
  signature: Signature,
  baseUnits: PositiveUnits,
  sol: SolPairBody.optional(),
});

export const ClaimBody = z.strictObject({
  outcome: z.enum(['claimed', 'already']),
});
