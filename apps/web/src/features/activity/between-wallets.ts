/**
 * Moves between the user's two wallets: the main wallet and the AI
 * allowance (PLAN.md section 3, "Activity": "moves between your two
 * wallets aren't counted as sales"). Such a move is listed with the kind
 * `between_wallets`, never as a send, a receive or a sale.
 */

/**
 * The user's other wallets, besides the main one: the allowance wallet
 * once it exists. None does yet, so this is empty for every user. When the
 * allowance lands, this returns its Swig wallet address (from the user's
 * record, never from a request) and the detection below starts to match.
 */
export function otherOwnWallets(): readonly string[] {
  return [];
}

/**
 * Whether an entry is a move between two of the user's own wallets: its
 * counterparty is one of `others` (otherOwnWallets). Returns false for
 * every entry until the allowance exists.
 */
export function isMoveBetweenOwnWallets(
  counterparty: string | null,
  others: readonly string[],
): boolean {
  return counterparty !== null && others.includes(counterparty);
}
