// What the user approved for one main-wallet transaction, checked before it
// is compared with a simulation. Amounts are the plan's effects plus the
// rents the caller computed; addresses the library can derive are checked
// again here, so a caller cannot point a "token account" at a stranger.

import type { Address } from '@solana/kit';
import * as z from 'zod';

import { AddressSchema, AmountSchema, QuantitySchema } from '../plan/schema';

const IdSchema = z.custom<Uint8Array>(
  (value) => value instanceof Uint8Array && value.length === 32,
);

const GainSchema = z.object({
  address: AddressSchema,
  /**
   * Lamports this account gains: its new rent-exempt minimum, less what it
   * already held. Zero when someone had already sent that much there.
   */
  lamports: QuantitySchema,
});

/** A token amount that arrives at `to`. `from` is null when the amount is wrapped SOL, which has no source token account. */
const CreditSchema = z.object({
  mint: AddressSchema,
  amount: AmountSchema,
  to: AddressSchema,
  from: AddressSchema.nullable(),
});

const MovedSchema = z.object({
  mint: AddressSchema,
  amount: AmountSchema,
  from: AddressSchema,
  to: AddressSchema,
});

const CreatedSchema = z.object({
  account: AddressSchema,
  mint: AddressSchema,
  owner: AddressSchema,
});

const ClosedSchema = z.object({
  account: AddressSchema,
  mint: AddressSchema,
});

const OpenSchema = z.object({
  account: AddressSchema,
  mint: AddressSchema,
  /**
   * What the main wallet pays to open this account: the rent-exempt minimum,
   * less any lamports already sent to the address. Zero when it is open.
   */
  rentLamports: QuantitySchema,
});

const Common = {
  main: AddressSchema,
  config: AddressSchema,
  /** The allowance's wallet address. Derived again from `config`, and from `id` when the caller still has it. */
  wallet: AddressSchema,
  /** The most priority fee, in lamports, on top of one signature's base fee. */
  maxPriorityFeeLamports: QuantitySchema,
  /** The 32-byte Swig id, when the caller still has it. Both addresses are then checked against findSwigAccounts. */
  id: IdSchema.optional(),
};

const HomeMoney = {
  /** Rent-exempt minimum of an empty system account, read by the caller. The wallet address must keep at least this. */
  rentExemptMinimum: AmountSchema,
  /** Lamports the wallet address sends to the main wallet. Zero when it is already at the minimum. */
  solHome: QuantitySchema,
  tokens: z.array(MovedSchema).max(8),
  /** Allowance token accounts this transaction closes. Their lamports go to the main wallet. */
  closes: z.array(ClosedSchema).max(8),
  /** Main-wallet token accounts this transaction may open. Existing ones must not gain lamports. */
  opens: z.array(OpenSchema).max(8),
};

export const ExpectedRootLedgerSchema = z.discriminatedUnion('kind', [
  z.object({
    ...Common,
    kind: z.literal('setup'),
    device: AddressSchema,
    lamportGains: z.array(GainSchema).max(16),
    tokens: z.array(CreditSchema).max(8),
    createdTokenAccounts: z.array(CreatedSchema).max(8),
  }),
  z.object({
    ...Common,
    kind: z.literal('stop'),
    /** Where the removed roles' rent goes, read from the account before the transaction. */
    rentClaimer: AddressSchema,
  }),
  z.object({
    ...Common,
    kind: z.literal('home'),
    ...HomeMoney,
  }),
  z.object({
    ...Common,
    kind: z.literal('stop_and_home'),
    rentClaimer: AddressSchema,
    ...HomeMoney,
  }),
]);

export type ExpectedRootLedger = z.infer<typeof ExpectedRootLedgerSchema>;

export type ExpectedSetup = Extract<ExpectedRootLedger, { kind: 'setup' }>;
export type ExpectedStop = Extract<ExpectedRootLedger, { kind: 'stop' }>;
export type ExpectedHome = Extract<ExpectedRootLedger, { kind: 'home' }>;
export type ExpectedStopAndHome = Extract<ExpectedRootLedger, { kind: 'stop_and_home' }>;

/** The fields a Move home and a packed stop-and-home share. */
export type HomeMovement = Pick<
  ExpectedHome,
  'main' | 'wallet' | 'rentExemptMinimum' | 'solHome' | 'tokens' | 'closes' | 'opens'
>;

export interface LamportGain {
  readonly address: Address;
  readonly lamports: bigint;
}
