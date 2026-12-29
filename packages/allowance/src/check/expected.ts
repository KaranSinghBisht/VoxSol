// What the user approved, checked before it is compared with anything. A
// zero amount, a zero minimum output or a zero maximum input would let a
// transaction pass that moves nothing the user heard about, or guarantees
// nothing back; such an approval is refused as `invalid_approval`.

import * as z from 'zod';

import { AddressSchema, AmountSchema, DecimalsSchema, QuantitySchema } from '../plan/schema';

const Common = {
  config: AddressSchema,
  device: AddressSchema,
  roleId: z.number().int().min(1).max(0xffff_ffff),
  maxPriorityFeeLamports: QuantitySchema,
};

const ExpectedSchema = z.discriminatedUnion('kind', [
  z.object({
    ...Common,
    kind: z.literal('pay'),
    mint: AddressSchema,
    decimals: DecimalsSchema,
    contact: AddressSchema,
    amount: AmountSchema,
  }),
  z
    .object({
      ...Common,
      kind: z.literal('trade'),
      inputMint: AddressSchema,
      outputMint: AddressSchema,
      maxInAmount: AmountSchema,
      minOutAmount: AmountSchema,
    })
    .refine((t) => t.inputMint !== t.outputMint),
]);

/** True when the approval is well formed: real addresses, and every amount above zero. */
export function isValidApproval(expected: unknown): boolean {
  return ExpectedSchema.safeParse(expected).success;
}
