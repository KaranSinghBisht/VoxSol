/**
 * What an exit asks for: 200,000 units at 50,000 micro-lamports. The priority
 * fee is 10,000 lamports. The largest exit measured on the program used about
 * 89,000 units, so the limit has room and the fee stays a number the check
 * can compute exactly.
 */
export const EXIT_COMPUTE = { unitLimit: 200_000, unitPrice: 50_000n } as const;

/** The most priority fee an exit may set. A lower fee is allowed. */
export const MAX_PRIORITY_FEE = 10_000n;

/** The classic token account is 165 bytes. Rent is read from the node for this length. */
export const TOKEN_ACCOUNT_BYTES = 165;
