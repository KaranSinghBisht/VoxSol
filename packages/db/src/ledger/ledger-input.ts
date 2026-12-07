import { z } from 'zod';
import {
  Base58Signature,
  BaseUnits,
  CurrencyCode,
  DecimalString,
  PositiveBaseUnits,
  RowId,
  SolanaAddress,
} from '../schemas.ts';

export const LEDGER_KINDS = ['swap', 'send', 'receive'] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

export const LEDGER_STATUSES = ['submitted', 'finalized', 'failed'] as const;
export type LedgerStatus = (typeof LEDGER_STATUSES)[number];

const Movement = z.strictObject({
  direction: z.enum(['in', 'out']),
  mint: SolanaAddress,
  amount: PositiveBaseUnits,
  /** US dollars per whole token at the time, or null if no price was known. */
  usdPrice: DecimalString.nullable(),
  /** The movement's value in the entry's currency at the time, or null. */
  fiatValue: DecimalString.nullable(),
});

export type LedgerMovement = z.output<typeof Movement>;

/** What the values were computed with: the user's currency and units of it per US dollar. */
const Valuation = z.strictObject({
  currency: CurrencyCode,
  usdRate: DecimalString.refine((rate) => /[1-9]/.test(rate)),
});

function hasDirections(kind: LedgerKind, movements: readonly LedgerMovement[]): boolean {
  const ins = movements.some((movement) => movement.direction === 'in');
  const outs = movements.some((movement) => movement.direction === 'out');
  if (kind === 'swap') return ins && outs;
  if (kind === 'send') return outs;
  return ins && !outs;
}

export const NewLedgerEntry = z
  .strictObject({
    signature: Base58Signature,
    kind: z.enum(LEDGER_KINDS),
    /** The proposal it came from: one of this user's own. Null for a receive. */
    proposalId: RowId.nullable(),
    status: z.enum(LEDGER_STATUSES),
    /** The slot it finalized in; set exactly when status is finalized. */
    finalizedSlot: BaseUnits.nullable(),
    /** The network fee the user paid, in lamports; null for a receive. */
    feeLamports: BaseUnits.nullable(),
    valuation: Valuation.nullable(),
    movements: z.array(Movement).min(1).max(8),
  })
  .refine((entry) => (entry.status === 'finalized') === (entry.finalizedSlot !== null))
  .refine((entry) => entry.kind !== 'receive' || entry.proposalId === null)
  .refine((entry) => hasDirections(entry.kind, entry.movements))
  .refine(
    (entry) =>
      entry.valuation !== null || entry.movements.every((movement) => movement.fiatValue === null),
  );

export type NewLedgerEntry = z.input<typeof NewLedgerEntry>;
