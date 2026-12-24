import { isAddress } from '@solana/kit';
import type { LandingView } from './resume';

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

/**
 * The allowance changed: everyone showing it looks again. The last scan stays
 * up until the new one answers. `except` is the one that made the change, and
 * has already looked.
 */
export function rescanLanding(except?: () => void): void {
  generation += 1;
  for (const hear of listeners) {
    if (hear !== except) hear();
  }
}

export function watchLanding(hear: () => void): () => void {
  listeners.add(hear);
  return () => {
    listeners.delete(hear);
  };
}
