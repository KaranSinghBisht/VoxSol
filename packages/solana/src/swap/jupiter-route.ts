/** The aggregator routes the swap allowlist accepts. */
export type RouteKind = 'jupiter.route_v2' | 'jupiter.shared_accounts_route_v2';

/** The fixed arguments of a v2 route, read from the front of its data. */
export interface RouteArgs {
  /** Exactly what leaves the user's source account, platform fee included when it is charged on the input. */
  readonly inAmount: bigint;
  /** The quote, net of the platform fee: about what the user's account receives. */
  readonly quotedOutAmount: bigint;
  readonly slippageBps: number;
  readonly platformFeeBps: number;
  readonly positiveSlippageBps: number;
}

const BPS = 10_000n;

/**
 * Account positions, from the IDL. route_v2: user_transfer_authority,
 * user_source_token_account, user_destination_token_account, source_mint,
 * destination_mint, source_token_program, destination_token_program,
 * destination_token_account (optional), event_authority, program.
 * shared_accounts_route_v2: program_authority, user_transfer_authority,
 * source_token_account, program_source_token_account,
 * program_destination_token_account, destination_token_account, source_mint,
 * destination_mint, source_token_program, destination_token_program,
 * event_authority, program.
 *
 * The event authority isn't listed, because no check rests on it: it signs
 * only Jupiter's own event log, and the program deployed on 10 Dec 2026
 * has shared routes name their program authority there instead.
 */
export const ROUTE_ACCOUNTS: Readonly<
  Record<
    RouteKind,
    {
      readonly authority: number;
      readonly source: number;
      readonly destination: number;
      readonly sourceMint: number;
      readonly destinationMint: number;
      readonly sourceTokenProgram: number;
      readonly destinationTokenProgram: number;
      readonly optionalDestination: number | null;
      readonly program: number;
    }
  >
> = {
  'jupiter.route_v2': {
    authority: 0,
    source: 1,
    destination: 2,
    sourceMint: 3,
    destinationMint: 4,
    sourceTokenProgram: 5,
    destinationTokenProgram: 6,
    optionalDestination: 7,
    program: 9,
  },
  'jupiter.shared_accounts_route_v2': {
    authority: 1,
    source: 2,
    destination: 5,
    sourceMint: 6,
    destinationMint: 7,
    sourceTokenProgram: 8,
    destinationTokenProgram: 9,
    optionalDestination: null,
    program: 11,
  },
};

/** The least a step of a route plan takes: which exchange (u8), its share (u16), two account indexes. */
const SMALLEST_STEP = 5;

/**
 * Reads a v2 route's arguments from the front: [shared routes only: id u8],
 * in_amount u64, quoted_out_amount u64, slippage_bps u16, platform_fee_bps
 * u16, positive_slippage_bps u16, then route_plan, a Vec<RoutePlanStepV2>
 * with at least one step and room for as many as it claims. Null when the
 * data can't hold that.
 *
 * The steps themselves are not decoded. They name the exchanges a route
 * passes through, Jupiter adds exchanges most weeks, and reading them
 * refused every route through a new one (found 11 Dec 2026). Nothing that
 * protects the user is in them: what may leave, the floor and the fee are
 * the fixed fields in front, and who is paid is bound by account position.
 */
export function parseRouteArgs(kind: RouteKind, data: Uint8Array): RouteArgs | null {
  const start = kind === 'jupiter.shared_accounts_route_v2' ? 9 : 8;
  const plan = start + 22;
  if (data.length < plan + 4) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const steps = view.getUint32(plan, true);
  if (steps === 0 || steps * SMALLEST_STEP > data.length - plan - 4) return null;
  return {
    inAmount: view.getBigUint64(start, true),
    quotedOutAmount: view.getBigUint64(start + 8, true),
    slippageBps: view.getUint16(start + 16, true),
    platformFeeBps: view.getUint16(start + 18, true),
    positiveSlippageBps: view.getUint16(start + 20, true),
  };
}

/**
 * The least the program lets the user receive, under the most conservative
 * reading the evidence leaves open (README.md, "Jupiter's on-chain floor"):
 * the slippage check is applied to the output before the platform fee comes
 * out of it. So floor(floor(quoted × (10,000 − slippage) / 10,000) ×
 * (10,000 − platform fee) / 10,000), with every division rounded down.
 * A slippage above 10,000 bps leaves no floor at all: 0.
 */
export function guaranteedOutput(args: RouteArgs): bigint {
  if (args.slippageBps > 10_000 || args.platformFeeBps > 10_000) return 0n;
  const afterSlippage = (args.quotedOutAmount * (BPS - BigInt(args.slippageBps))) / BPS;
  return (afterSlippage * (BPS - BigInt(args.platformFeeBps))) / BPS;
}

/** A JupiterZ fill's amounts: exactly what leaves the taker and what reaches the taker. */
export interface FillArgs {
  readonly inputAmount: bigint;
  readonly outputAmount: bigint;
}

/** Reads fill(input_amount u64, output_amount u64, expire_at i64); the shape check fixed the length. */
export function parseFillArgs(data: Uint8Array): FillArgs {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return { inputAmount: view.getBigUint64(8, true), outputAmount: view.getBigUint64(16, true) };
}

/**
 * Fill account positions, from the order engine IDL: taker, maker, then the
 * taker's and maker's token accounts for each side (optional: the program
 * address stands for "none", and native SOL moves instead), the mints and
 * token programs, and the System program.
 */
export const FILL_ACCOUNTS = {
  taker: 0,
  maker: 1,
  takerInput: 2,
  takerOutput: 4,
  inputMint: 6,
  inputTokenProgram: 7,
  outputMint: 8,
  outputTokenProgram: 9,
  systemProgram: 10,
} as const;
