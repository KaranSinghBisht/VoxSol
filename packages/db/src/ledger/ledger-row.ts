import * as z from 'zod';
import { RowId } from '../schemas.ts';
import { LEDGER_KINDS, LEDGER_STATUSES } from './ledger-input.ts';

/** A movement as the entry query builds it: every number already text. */
const MovementRow = z.object({
  direction: z.enum(['in', 'out']),
  mint: z.string(),
  amount: z.string(),
  usd_price: z.string().nullable(),
  fiat_value: z.string().nullable(),
});

export const LedgerEntryRow = z
  .object({
    id: RowId,
    signature: z.string(),
    kind: z.enum(LEDGER_KINDS),
    proposal_id: RowId.nullable(),
    status: z.enum(LEDGER_STATUSES),
    finalized_slot: z.string().nullable(),
    fee_lamports: z.string().nullable(),
    currency: z.string().nullable(),
    usd_rate: z.string().nullable(),
    created_at: z.date(),
    status_changed_at: z.date(),
    movements: z.array(MovementRow),
  })
  .transform((row) => ({
    id: row.id,
    signature: row.signature,
    kind: row.kind,
    proposalId: row.proposal_id,
    status: row.status,
    finalizedSlot: row.finalized_slot,
    feeLamports: row.fee_lamports,
    valuation:
      row.currency === null || row.usd_rate === null
        ? null
        : { currency: row.currency, usdRate: row.usd_rate },
    movements: row.movements.map((movement) => ({
      direction: movement.direction,
      mint: movement.mint,
      amount: movement.amount,
      usdPrice: movement.usd_price,
      fiatValue: movement.fiat_value,
    })),
    createdAt: row.created_at,
    statusChangedAt: row.status_changed_at,
  }));

/** A ledger entry with its movements. Every amount, slot, price and value is a decimal string. */
export type LedgerEntry = z.output<typeof LedgerEntryRow>;
