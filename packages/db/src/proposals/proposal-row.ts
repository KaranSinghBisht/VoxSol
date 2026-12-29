import * as z from 'zod';
import { isJsonObject, type JsonObject } from '../json.ts';
import { Language, RowId, UserId } from '../schemas.ts';
import { PROPOSAL_SOURCES, PROPOSAL_STATUSES, ProposalIntent } from './proposal-input.ts';

const Bounds = z.object({
  kind: z.enum(['swap', 'send']),
  input_mint: z.string(),
  input_amount: z.string(),
  output_mint: z.string().nullable(),
  min_output_amount: z.string().nullable(),
  contact_id: RowId.nullable(),
  recipient_address: z.string().nullable(),
  max_fee_lamports: z.string(),
});

type BoundsRow = z.output<typeof Bounds>;

export type ProposalBounds =
  | {
      readonly kind: 'swap';
      readonly inputMint: string;
      readonly inputAmount: string;
      readonly outputMint: string;
      readonly minOutputAmount: string;
      readonly maxFeeLamports: string;
    }
  | {
      readonly kind: 'send';
      readonly inputMint: string;
      readonly inputAmount: string;
      readonly contactId: string;
      /** The contact's address when the proposal was made. */
      readonly recipientAddress: string;
      readonly maxFeeLamports: string;
    };

/** The bounds as callers see them; the table's check constraints guarantee the shape. */
function toBounds(row: BoundsRow): ProposalBounds | null {
  const common = {
    inputMint: row.input_mint,
    inputAmount: row.input_amount,
    maxFeeLamports: row.max_fee_lamports,
  };
  if (row.kind === 'swap' && row.output_mint !== null && row.min_output_amount !== null) {
    return {
      kind: 'swap',
      ...common,
      outputMint: row.output_mint,
      minOutputAmount: row.min_output_amount,
    };
  }
  if (row.kind === 'send' && row.contact_id !== null && row.recipient_address !== null) {
    return {
      kind: 'send',
      ...common,
      contactId: row.contact_id,
      recipientAddress: row.recipient_address,
    };
  }
  return null;
}

/** The issued transaction a submit claimed (migration 0011): its message hash and last valid height. */
export interface ClaimedTransaction {
  readonly messageHash: string;
  readonly lastValidBlockHeight: string;
}

function claimedOf(hash: string | null, height: string | null): ClaimedTransaction | null {
  return hash === null || height === null
    ? null
    : { messageHash: hash, lastValidBlockHeight: height };
}

export const ProposalRow = Bounds.extend({
  id: RowId,
  user_id: UserId,
  source: z.enum(PROPOSAL_SOURCES),
  intent: ProposalIntent,
  language: Language,
  preview_text: z.string(),
  preview_speech: z.string().nullable(),
  unsigned_transaction: z.string().nullable(),
  rebuild: z.custom<JsonObject>(isJsonObject).nullable(),
  status: z.enum(PROPOSAL_STATUSES),
  transaction_signature: z.string().nullable(),
  failure_code: z.string().nullable(),
  created_at: z.date(),
  expires_at: z.date(),
  status_changed_at: z.date(),
  claimed_message_hash: z.string().nullable(),
  claimed_last_valid_block_height: z.string().nullable(),
}).transform((row, ctx) => {
  const bounds = toBounds(row);
  if (bounds === null) {
    ctx.addIssue({ code: 'custom', message: 'bounds' });
    return z.NEVER;
  }
  return {
    id: row.id,
    source: row.source,
    intent: row.intent,
    language: row.language,
    previewText: row.preview_text,
    previewSpeech: row.preview_speech,
    bounds,
    unsignedTransaction: row.unsigned_transaction,
    rebuild: row.rebuild,
    status: row.status,
    transactionSignature: row.transaction_signature,
    failureCode: row.failure_code,
    claimedTransaction: claimedOf(row.claimed_message_hash, row.claimed_last_valid_block_height),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    statusChangedAt: row.status_changed_at,
  };
});

export type Proposal = z.output<typeof ProposalRow>;
