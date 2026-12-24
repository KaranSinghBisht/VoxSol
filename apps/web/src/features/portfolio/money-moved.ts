/**
 * Money that moved while the balances were on screen. The AI allowance is
 * set up, spent from, stopped and emptied under the balances themselves,
 * which would go on showing the amounts from before. Send and Swap need none
 * of this: VoxSol's server records those, and reads the chain afresh for the
 * next question (server/balance-refresh.ts).
 */
const listeners = new Set<() => void>();
let lastMove: number | null = null;

/** Something moved the user's money, and Solana says it is final. */
export function moneyMoved(): void {
  lastMove = Date.now();
  for (const hear of listeners) hear();
}

/**
 * When to ask for the balances again after a move, in milliseconds. The
 * server reuses balances for 15 seconds (server/sources.ts), so the first
 * answer can be from before the move. The second can't.
 */
export const ASK_AGAIN_MS: readonly number[] = [0, 16_000];

/** What is left of those times for balances that load for the first time now, just after a move. */
function stillToAsk(): readonly number[] {
  if (lastMove === null) return [];
  const since = Math.max(0, Date.now() - lastMove);
  return ASK_AGAIN_MS.map((ms) => ms - since).filter((ms) => ms > 0);
}

/** Asks again after every move, until the returned function is called. A newer move starts over. */
export function askAfterMoves(ask: () => void): () => void {
  let timers = stillToAsk().map((ms) => setTimeout(ask, ms));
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
