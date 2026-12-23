/**
 * Money that moved while the balances card was on screen. The AI allowance
 * is set up, spent from, stopped and emptied on the home screen itself,
 * where the card would go on showing the amounts from before. Send and Swap
 * need none of this: coming back from them loads the card again.
 */
const listeners = new Set<() => void>();

/** Something moved the user's money, and Solana says it is final. */
export function moneyMoved(): void {
  for (const hear of listeners) hear();
}

/**
 * When to ask for the balances again after a move, in milliseconds. The
 * server reuses balances for 15 seconds (server/sources.ts), so the first
 * answer can be from before the move. The second can't.
 */
export const ASK_AGAIN_MS: readonly number[] = [0, 16_000];

/** Asks again after every move, until the returned function is called. A newer move starts over. */
export function askAfterMoves(ask: () => void): () => void {
  let timers: readonly ReturnType<typeof setTimeout>[] = [];
  const cancel = () => {
    for (const timer of timers) clearTimeout(timer);
  };
  const hear = () => {
    cancel();
    timers = ASK_AGAIN_MS.map((ms) => setTimeout(ask, ms));
  };
  listeners.add(hear);
  return () => {
    listeners.delete(hear);
    cancel();
  };
}
