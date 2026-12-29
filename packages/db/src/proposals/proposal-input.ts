import { SendIntent, SwapIntent } from '@voxsol/intents';
import * as z from 'zod';
import { JsonObjectSchema } from '../json.ts';
import {
  BaseUnits,
  Language,
  PositiveBaseUnits,
  RowId,
  SolanaAddress,
  StorableText,
} from '../schemas.ts';

export const PROPOSAL_SOURCES = ['app', 'voice', 'chat', 'mcp'] as const;
export type ProposalSource = (typeof PROPOSAL_SOURCES)[number];

export const PROPOSAL_STATUSES = [
  'pending',
  'approved',
  'submitted',
  'finalized',
  'failed',
  'expired',
  'cancelled',
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

/** How long a proposal waits for the user's approval. The database checks it too. */
export const PROPOSAL_LIFETIME_MS = 10 * 60 * 1000;

/** The only intents a proposal can carry. */
export const ProposalIntent = z.union([SwapIntent, SendIntent]);
export type ProposalIntent = z.output<typeof ProposalIntent>;

/** What the user approves for a swap: exactly this much leaves, at least this much arrives. */
const SwapBounds = z
  .strictObject({
    kind: z.literal('swap'),
    inputMint: SolanaAddress,
    inputAmount: PositiveBaseUnits,
    outputMint: SolanaAddress,
    minOutputAmount: PositiveBaseUnits,
    maxFeeLamports: BaseUnits,
  })
  .refine((bounds) => bounds.inputMint !== bounds.outputMint);

/**
 * What the user approves for a send: this much to one of their own signed
 * contacts. The recipient's address is read from that contact, never taken
 * from the caller.
 */
const SendBounds = z.strictObject({
  kind: z.literal('send'),
  inputMint: SolanaAddress,
  inputAmount: PositiveBaseUnits,
  contactId: RowId,
  maxFeeLamports: BaseUnits,
});

/** A versioned transaction in base64: at most 1,232 bytes on the wire, so at most 1,644 characters. */
const UnsignedTransaction = z
  .string()
  .max(1644)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/);

export const NewProposal = z
  .strictObject({
    source: z.enum(PROPOSAL_SOURCES),
    intent: ProposalIntent,
    /** The language the user was shown and told the preview in. */
    language: Language,
    /** The preview exactly as shown on screen (from @voxsol/spoken-preview). */
    previewText: StorableText.min(1).max(2000),
    /** The preview exactly as spoken, or null if nothing was spoken. */
    previewSpeech: StorableText.min(1).max(2000).nullable(),
    bounds: z.discriminatedUnion('kind', [SwapBounds, SendBounds]),
    unsignedTransaction: UnsignedTransaction.nullable(),
    /** What rebuilds the transaction when its quote or blockhash expires. */
    rebuild: JsonObjectSchema.nullable(),
  })
  .refine((proposal) => proposal.intent.type === proposal.bounds.kind)
  .refine((proposal) => proposal.unsignedTransaction !== null || proposal.rebuild !== null);

export type NewProposal = z.input<typeof NewProposal>;
