// json-rpc.ts runs under plain Node in scripts: keep this free of imports.

/**
 * Three answers say "not now" rather than no, and the same question is worth
 * asking again in a moment:
 *
 * - NODE_BEHIND, the JSON-RPC error of a node that hasn't reached the slot
 *   it was asked to be at (`minContextSlot`). One address stands for many
 *   nodes, so a read and the simulation after it can reach two of them, the
 *   second a slot behind: on 11 Dec 2026 that was a quarter of the server's
 *   checks of a swap. A slot is a fraction of a second.
 * - TOO_MANY_REQUESTS, the HTTP status of a provider's limit per second.
 * - SERVER_FAULTS, the HTTP statuses of a provider that failed to answer at
 *   all. On 14 Dec 2026 PublicNode answered some reads with HTTP 500 and
 *   "broker: node error", and the same read a moment later worked; taken
 *   as final, one such fault hid the AI allowance on the home screen.
 *   A fault says nothing about the chain, so asking again shops for no "yes".
 */
export const NODE_BEHIND = -32016n;
export const TOO_MANY_REQUESTS = 429;
export const SERVER_FAULTS: ReadonlySet<number> = new Set([500, 502, 503, 504]);

/** How long to wait before each time of asking again, in milliseconds. Then "not now" is a refusal. */
export const ASK_AGAIN_PAUSES_MS: readonly number[] = [250, 400, 600];

export function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
