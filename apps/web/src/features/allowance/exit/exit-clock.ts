import { LIFE_LAG_BLOCKS } from '@/features/send/send-state';

/**
 * A blockhash lives 150 slots (Solana's MAX_PROCESSING_AGE). The send feature
 * adds LIFE_LAG_BLOCKS for a lagging RPC. "The AI is off" waits for both.
 * The home transaction does not.
 */
export const BLOCKHASH_SLOTS = 150n;
export const RECHECK_SLOTS = BLOCKHASH_SLOTS + LIFE_LAG_BLOCKS;

/** Refresh the open sheet this long before staleAtMs, so the tap still has a fresh permit. */
export const STALE_LEAD_MS = 1_000;
