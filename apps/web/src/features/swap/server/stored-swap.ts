import 'server-only';
import { tokenForMint } from '@voxsol/intents/tokens';
import * as z from 'zod';
import { PositiveU64String, U64String } from '@/features/send/contract';
import {
  SWAP_FAILURES,
  SWAP_STATUSES,
  type SwapError,
  type SwapFailure,
  type SwapStatusJson,
} from '../contract';
import type { StoredSwap } from './deps';
import { readSwapRebuild } from './records';

/** The part of @voxsol/db's Proposal a swap reads, by structure (as sends' stored-proposal.ts). */
export interface SwapProposalLike {
  readonly id: string;
  readonly status: string;
  readonly bounds: {
    readonly kind: 'send' | 'swap';
    readonly inputMint: string;
    readonly inputAmount: string;
    readonly maxFeeLamports: string;
    readonly outputMint?: string;
    readonly minOutputAmount?: string;
  };
  readonly rebuild: unknown;
  readonly transactionSignature: string | null;
  readonly failureCode: string | null;
  readonly claimedTransaction?: {
    readonly messageHash: string;
    readonly lastValidBlockHeight: string;
  } | null;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

const SwapBounds = z.object({
  kind: z.literal('swap'),
  inputMint: z.string(),
  inputAmount: PositiveU64String,
  outputMint: z.string(),
  minOutputAmount: PositiveU64String,
  maxFeeLamports: U64String,
});

function claimedOf(claimed: SwapProposalLike['claimedTransaction']): StoredSwap['claimed'] {
  if (claimed === undefined || claimed === null) return null;
  if (!U64String.safeParse(claimed.lastValidBlockHeight).success) return null;
  return {
    messageHash: claimed.messageHash,
    lastValidBlockHeight: BigInt(claimed.lastValidBlockHeight),
  };
}

/** A stored proposal as a swap, or null when it is a send or not one this version wrote. */
export function readStoredSwap(proposal: SwapProposalLike): StoredSwap | null {
  const bounds = SwapBounds.safeParse(proposal.bounds);
  const status = z.enum(SWAP_STATUSES).safeParse(proposal.status);
  if (!bounds.success || !status.success) return null;
  const from = tokenForMint(bounds.data.inputMint);
  const to = tokenForMint(bounds.data.outputMint);
  const rebuild = readSwapRebuild(proposal.rebuild);
  if (from === null || to === null || rebuild === null) return null;
  return {
    id: proposal.id,
    status: status.data,
    from,
    to,
    amount: BigInt(bounds.data.inputAmount),
    minOutput: BigInt(bounds.data.minOutputAmount),
    maxFeeLamports: BigInt(bounds.data.maxFeeLamports),
    rebuild,
    signature: proposal.transactionSignature,
    failureCode: proposal.failureCode,
    claimed: claimedOf(proposal.claimedTransaction ?? null),
    createdAt: proposal.createdAt,
    expiresAt: proposal.expiresAt,
  };
}

export function failureOf(code: string | null): SwapFailure {
  return SWAP_FAILURES.find((failure) => failure === code) ?? 'other';
}

/** Where a swap stands; an overdue pending one reads as expired, as the database would mark it. */
export function statusOf(
  proposal: StoredSwap,
  now: number,
  transactionId: string | null = null,
): SwapStatusJson {
  const overdue = proposal.status === 'pending' && proposal.expiresAt.getTime() <= now;
  return {
    status: overdue ? 'expired' : proposal.status,
    signature: proposal.signature,
    transactionId,
    failure: proposal.status === 'failed' ? failureOf(proposal.failureCode) : null,
  };
}

/** Why a proposal can't take a fresh quote or a first submit, or null. */
export function notOpen(proposal: StoredSwap, now: number): SwapError | null {
  if (proposal.status === 'expired') return 'expired';
  if (proposal.status !== 'pending') return 'not_pending';
  return proposal.expiresAt.getTime() <= now ? 'expired' : null;
}

/** True once a transaction was claimed for it: a later submit reports and sends nothing. */
export function wasClaimed(proposal: StoredSwap): boolean {
  if (proposal.status === 'submitted' || proposal.status === 'finalized') return true;
  return proposal.status === 'failed' && proposal.signature !== null;
}
