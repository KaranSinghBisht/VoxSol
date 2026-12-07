import { Intent, U64_MAX } from '@voxsol/intents';
import { z } from 'zod';
import { PROPOSAL_SOURCES } from '../proposals/proposal-input.ts';
import {
  Base58Signature,
  BaseUnits,
  FixedCode,
  Language,
  PositiveBaseUnits,
  RowId,
  SolanaAddress,
} from '../schemas.ts';

/**
 * What each kind of audit entry holds. Every schema is strict, so no field
 * outside these lists (a token, a key, a transcript, audio) can be written,
 * and every value is a string or null, so it hashes the same after a trip
 * through jsonb. Amounts are base units as decimal strings.
 */

/** A balance change from a simulation: base units, negative when the balance falls. */
const SignedBaseUnits = z
  .string()
  .regex(/^-?(0|[1-9][0-9]{0,19})$/, { abort: true })
  .refine((text) => {
    const value = BigInt(text);
    return (value < 0n ? -value : value) <= U64_MAX;
  });

/** An entry of one kind, about one of the user's proposals or none. */
function entry<K extends string, D extends z.ZodType>(kind: K, data: D) {
  return z.strictObject({ kind: z.literal(kind), proposalId: RowId.nullable(), data });
}

const IntentEntry = entry(
  'intent',
  z.strictObject({ source: z.enum(PROPOSAL_SOURCES), intent: Intent }),
);

const SimulationEntry = entry(
  'simulation',
  z.strictObject({
    changes: z.array(z.strictObject({ mint: SolanaAddress, delta: SignedBaseUnits })).max(16),
    feeLamports: BaseUnits,
  }),
);

/** The bounds exactly as approved, and how. */
const ApprovalEntry = entry(
  'approval',
  z.strictObject({
    method: z.enum(['passkey', 'tap']),
    inputMint: SolanaAddress,
    inputAmount: PositiveBaseUnits,
    outputMint: SolanaAddress.nullable(),
    minOutputAmount: PositiveBaseUnits.nullable(),
    recipientAddress: SolanaAddress.nullable(),
    maxFeeLamports: BaseUnits,
  }),
);

const SignatureEntry = entry('signature', z.strictObject({ signature: Base58Signature }));

/**
 * Only an HMAC of the transcript under the user's own random key, so the
 * transcript itself can be deleted, a short command can't be guessed back
 * from the log, and erasing the key ends any way to test a guess. Written
 * by appendTranscript only, which computes the HMAC.
 */
export const TranscriptEntry = entry(
  'transcript',
  z.strictObject({
    hmac: z.string().regex(/^[0-9a-f]{64}$/),
    language: Language,
    source: z.enum(['voice', 'chat', 'mcp']),
  }),
);

const OutcomeEntry = entry(
  'outcome',
  z.strictObject({
    status: z.enum(['finalized', 'failed', 'cancelled', 'expired']),
    slot: BaseUnits.nullable(),
    code: FixedCode.nullable(),
  }),
);

/** Every entry appendAudit takes. A transcript goes through appendTranscript instead. */
export const NewAuditEntry = z.discriminatedUnion('kind', [
  IntentEntry,
  SimulationEntry,
  ApprovalEntry,
  SignatureEntry,
  OutcomeEntry,
]);

export type NewAuditEntry = z.input<typeof NewAuditEntry>;
export type AuditKind = NewAuditEntry['kind'] | 'transcript';

/** A transcript to record: its text is hashed with the user's key and never stored. */
export const NewTranscript = z.strictObject({
  proposalId: RowId.nullable(),
  text: z.string().min(1).max(10_000),
  language: Language,
  source: z.enum(['voice', 'chat', 'mcp']),
});

export type NewTranscript = z.input<typeof NewTranscript>;
