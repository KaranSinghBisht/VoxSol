import { isAddress } from '@solana/kit';
import type { LandingView } from './screen';

/**
 * The scan on screen. A newer request that has not answered yet keeps the
 * previous scan, so the sheet does not go blank between the two.
 */
export function shownLanding(
  wallet: string,
  identity: string,
  slot: { readonly key: string; readonly landing: LandingView } | null,
  nonce: number,
): LandingView {
  if (!isAddress(wallet)) return 'quiet';
  if (slot === null) return 'hidden';
  if (slot.key === `${identity}:${String(nonce)}`) return slot.landing;
  if (slot.key.startsWith(`${identity}:`)) return slot.landing;
  return 'hidden';
}

export function landingKey(userId: string, wallet: string, nonce: number): string {
  return `${userId}:${wallet}:${String(nonce)}`;
}

let generation = 0;
const listeners = new Set<() => void>();

export function landingNonce(): number {
  return generation;
}

/** Ask the landing hook to scan again. The last scan stays up until this one answers. */
export function rescanLanding(): void {
  generation += 1;
  for (const hear of listeners) hear();
}

export function watchLanding(hear: () => void): () => void {
  listeners.add(hear);
  return () => {
    listeners.delete(hear);
  };
}
