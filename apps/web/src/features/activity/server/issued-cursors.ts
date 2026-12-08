import 'server-only';
import { createHash } from 'node:crypto';

/**
 * The cursors this server instance handed out, to whom, for half an hour.
 * A cursor names positions only, but one made up (with real signatures
 * from anywhere) would skip the caches and cost provider calls, so the
 * route takes only a cursor it handed this user recently. Kept in memory,
 * so per instance: a cursor from another instance, or from before a cold
 * start, is refused as expired and the list starts again from the top. A
 * store shared across instances is a follow-up (README.md).
 */
export const CURSOR_LIFETIME_MS = 30 * 60_000;
const MAX_CURSORS = 20_000;

export interface CursorMemory {
  remember(userId: string, cursor: string): void;
  knows(userId: string, cursor: string): boolean;
}

function keyOf(userId: string, cursor: string): string {
  return createHash('sha256').update(`${userId}\n${cursor}`).digest('hex');
}

export function createCursorMemory(now: () => number = Date.now): CursorMemory {
  const expiries = new Map<string, number>();
  return {
    remember(userId, cursor) {
      const key = keyOf(userId, cursor);
      expiries.delete(key);
      expiries.set(key, now() + CURSOR_LIFETIME_MS);
      // A Map keeps insertion order: past the limit the oldest is forgotten.
      for (const oldest of expiries.keys()) {
        if (expiries.size <= MAX_CURSORS) break;
        expiries.delete(oldest);
      }
    },
    knows(userId, cursor) {
      const expiry = expiries.get(keyOf(userId, cursor));
      return expiry !== undefined && now() < expiry;
    },
  };
}
