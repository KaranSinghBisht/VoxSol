import type { ChainStatus } from '../follow';

export interface FinalizedPoint {
  readonly height: bigint;
  readonly slot: bigint;
}

export interface StatusRead {
  readonly slot: bigint;
  readonly value: unknown;
}

type Seen =
  | { readonly kind: 'finalized'; readonly failed: boolean }
  | { readonly kind: 'pending' }
  | { readonly kind: 'absent' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** A status object means the node has seen the signature. Only a null value is absent. */
function seenOf(value: unknown): Seen | null {
  if (value === null) return { kind: 'absent' };
  if (!isRecord(value)) return null;
  const commitment = value['confirmationStatus'];
  if (commitment === 'processed' || commitment === 'confirmed') return { kind: 'pending' };
  if (commitment === 'finalized') {
    return { kind: 'finalized', failed: value['err'] !== null && value['err'] !== undefined };
  }
  if (commitment === null || commitment === undefined) return { kind: 'pending' };
  return null;
}

/**
 * Absent counts only when the status was answered at or after the finalized
 * point. A lagging backend must not expire a transaction that may have landed.
 */
export function statusAt(point: FinalizedPoint, answer: StatusRead): ChainStatus | null {
  const seen = seenOf(answer.value);
  if (seen === null) return null;
  if (seen.kind === 'absent') {
    if (answer.slot < point.slot) return null;
    return { seen: 'absent', finalizedHeight: point.height };
  }
  if (seen.kind === 'pending') return { seen: 'pending' };
  return { seen: 'finalized', failed: seen.failed };
}

/** Reads the finalized point first, and does not ask for status when that read fails. */
export async function statusFromPoint(
  point: () => Promise<FinalizedPoint | null>,
  status: () => Promise<StatusRead | null>,
): Promise<ChainStatus | null> {
  const finalized = await point();
  if (finalized === null) return null;
  const answer = await status();
  if (answer === null) return null;
  return statusAt(finalized, answer);
}
