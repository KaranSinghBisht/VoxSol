/** What the device key may pay on top of the base fee: 1,000,000 units at 50,000 micro-lamports. */
export const DEVICE_COMPUTE = { unitLimit: 1_000_000, unitPrice: 50_000n } as const;

/** unitPrice * unitLimit / 1_000_000. A higher priority fee is refused before simulation. */
export const DEVICE_MAX_PRIORITY_FEE_LAMPORTS = 50_000n;

/** Below this, the screen says to stop and set the allowance up again. Topping up is not this slice. */
export const FEE_LOW_LAMPORTS = 2_000_000n;

/** Extra exchange names a route request may add, on top of the compiled three. */
export const MAX_EXCLUDE_NAMES = 10;
