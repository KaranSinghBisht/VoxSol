import 'server-only';
import { isAddress } from '@solana/kit';
import { tokenForMint } from '@voxsol/intents/tokens';
import { z } from 'zod';
import { PositiveU64String, SEND_STATUSES, U64String } from '../contract';
import type { StoredSend } from './deps';
import { readRebuild } from './records';

/**
 * The part of @voxsol/db's Proposal a send reads, by structure, so this
 * feature needs no dependency on the database package: the route lane
 * passes getProposal's result straight to readStoredSend.
 */
export interface ProposalLike {
  readonly id: string;
  readonly status: string;
  readonly bounds: {
    readonly kind: 'send' | 'swap';
    readonly inputMint: string;
    readonly inputAmount: string;
    readonly maxFeeLamports: string;
    readonly contactId?: string;
    readonly recipientAddress?: string;
  };
  readonly rebuild: unknown;
  readonly transactionSignature: string | null;
  readonly failureCode: string | null;
  readonly expiresAt: Date;
}

const SendBounds = z.object({
  kind: z.literal('send'),
  inputMint: z.string(),
  inputAmount: PositiveU64String,
  maxFeeLamports: U64String,
  contactId: z.string(),
  recipientAddress: z.string().refine((value) => isAddress(value)),
});

/**
 * A stored proposal as a send, or null when it is a swap, names a mint
 * outside the registry, or carries a `rebuild` this version didn't write:
 * the routes then answer as if there were no such send.
 */
export function readStoredSend(proposal: ProposalLike): StoredSend | null {
  const bounds = SendBounds.safeParse(proposal.bounds);
  const status = z.enum(SEND_STATUSES).safeParse(proposal.status);
  if (!bounds.success || !status.success) return null;
  const token = tokenForMint(bounds.data.inputMint);
  const rebuild = readRebuild(proposal.rebuild);
  if (token === null || rebuild === null) return null;
  return {
    id: proposal.id,
    status: status.data,
    token,
    amount: BigInt(bounds.data.inputAmount),
    contactId: bounds.data.contactId,
    recipient: bounds.data.recipientAddress,
    maxFeeLamports: BigInt(bounds.data.maxFeeLamports),
    rebuild,
    transactionSignature: proposal.transactionSignature,
    failureCode: proposal.failureCode,
    expiresAt: proposal.expiresAt,
  };
}
