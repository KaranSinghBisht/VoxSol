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

/**
 * What a simulation showed. For a send, `messageHash` names the issued
 * transaction it simulated (the SHA-256 of its message bytes, as
 * issued_transactions keeps it), so each transaction the server issues is
 * in the chain with what it does.
 */
const SimulationEntry = entry(
  'simulation',
  z.strictObject({
    changes: z.array(z.strictObject({ mint: SolanaAddress, delta: SignedBaseUnits })).max(16),
    feeLamports: BaseUnits,
    messageHash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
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

/** A time as Date.prototype.toISOString writes it: the time a signed message carries. */
const SignedTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

/** A version label of the Terms or the privacy notice. */
const DocumentVersion = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);

/**
 * How sanctions screening answered, when the route screened: the outcome,
 * and a short fixed note (the list's publication date for clear or listed,
 * why it couldn't say otherwise). Null for a change the route doesn't screen.
 */
const Screening = {
  screening: z.enum(['clear', 'listed', 'cannot_say']).nullable(),
  screeningNote: z
    .string()
    .regex(/^[a-z0-9_-]{1,32}$/)
    .nullable(),
};

/** An entry about the user's account, not a proposal. */
function accountEntry<K extends string, D extends z.ZodType>(kind: K, data: D) {
  return z.strictObject({ kind: z.literal(kind), proposalId: z.null(), data });
}

/** A first-use statement: what the user signed and what the server decided. */
const FirstUseEntry = accountEntry(
  'first_use',
  z.strictObject({
    decision: z.enum(['stored', 'refused']),
    wallet: SolanaAddress,
    termsVersion: DocumentVersion,
    privacyVersion: DocumentVersion,
    signedAt: SignedTime,
    signature: Base58Signature,
    ...Screening,
  }),
);

/**
 * An address book change: its number, action, address, the book hash it
 * signs and the signature, so the entry points at exactly one signed change.
 * The name stays in contact_changes.
 */
const ContactChangeEntry = accountEntry(
  'contact_change',
  z.strictObject({
    decision: z.enum(['stored', 'refused']),
    changeNumber: z.string().regex(/^[1-9][0-9]{0,15}$/),
    action: z.enum(['add', 'remove']),
    address: SolanaAddress,
    bookHash: z.string().regex(/^[0-9a-f]{64}$/),
    signedAt: SignedTime,
    signature: Base58Signature,
    ...Screening,
  }),
);

/**
 * A connected app's client ID: an https URL such as Claude's metadata
 * document, no query or fragment. Only clients compiled into the app reach
 * the log, but the shape is checked here too.
 */
const OAuthClientId = z
  .string()
  .max(256)
  .regex(/^https:\/\/[a-z0-9.-]+(?:\/[A-Za-z0-9._~-]+)*$/);

/** Which connection, and to which client. */
const Connection = { grantId: RowId, clientId: OAuthClientId };

/** A connection completed its first token exchange, with what it may do. */
const McpConnectEntry = accountEntry(
  'mcp_connect',
  z.strictObject({ ...Connection, scope: z.enum(['read', 'read propose']) }),
);

/**
 * A live connection ended: by the user (Connected apps), by the client
 * itself (RFC 7009), by a newer connection to the same client, by a code
 * exchange that failed its checks, or by the owner ending every connection
 * at once (`operator`, written by voxsol.revoke_all_oauth_grants). `connected` says whether it had
 * ever completed, so an approval that never did reads as one.
 */
const McpRevokeEntry = accountEntry(
  'mcp_revoke',
  z.strictObject({
    ...Connection,
    by: z.enum(['user', 'client', 'replaced', 'mismatch', 'operator']),
    connected: z.boolean(),
  }),
);

/** A code or a retired refresh token came back: two parties held it, so the connection ended. */
const McpReuseEntry = accountEntry(
  'mcp_reuse',
  z.strictObject({ ...Connection, token: z.enum(['code', 'refresh']) }),
);

/** Every entry appendAudit takes. A transcript goes through appendTranscript instead. */
export const NewAuditEntry = z.discriminatedUnion('kind', [
  IntentEntry,
  SimulationEntry,
  ApprovalEntry,
  SignatureEntry,
  OutcomeEntry,
  FirstUseEntry,
  ContactChangeEntry,
  McpConnectEntry,
  McpRevokeEntry,
  McpReuseEntry,
]);

export type NewAuditEntry = z.input<typeof NewAuditEntry>;
export type AuditKind = NewAuditEntry['kind'] | 'transcript';

/**
 * Every kind the audit_log table takes, in one place: the check in
 * migrations/0013_oauth.sql (the latest to replace it) must list exactly
 * these (test/account-audit.test.ts compares them, and the AuditKind
 * union). A migration that adds a kind replaces that check whole, listing all.
 */
export const AUDIT_KINDS = [
  'intent',
  'simulation',
  'approval',
  'signature',
  'transcript',
  'outcome',
  'first_use',
  'contact_change',
  'mcp_connect',
  'mcp_revoke',
  'mcp_reuse',
] as const satisfies readonly AuditKind[];

/** A transcript to record: its text is hashed with the user's key and never stored. */
export const NewTranscript = z.strictObject({
  proposalId: RowId.nullable(),
  text: z.string().min(1).max(10_000),
  language: Language,
  source: z.enum(['voice', 'chat', 'mcp']),
});

export type NewTranscript = z.input<typeof NewTranscript>;
