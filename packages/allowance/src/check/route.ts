// A minimal local reader for Jupiter's v2 exact-in routes, the only swap the
// trade role's check accepts. @voxsol/solana reads routes the same way in
// src/swap/jupiter-route.ts but does not export it (its package exports stop
// at check, decode, verify...), so the parts needed here are repeated, from
// the same source: the discriminators in its src/check/shapes.ts, the
// account positions and the minimum-output rule in its jupiter-route.ts.
// What this version does not do: parse the route plan to its end. Its parser
// needs the whole route-plan schema (src/swap/route-plan-schema.ts); without
// it, bytes after the plan (which the program never reads) are not refused
// here. Every field this check relies on sits before the plan.

import type { Address } from '@solana/kit';

import { readU16, readU64 } from '../bytes';

export type RouteKind = 'route_v2' | 'shared_accounts_route_v2';

const DISCRIMINATORS: Readonly<Record<RouteKind, readonly number[]>> = {
  route_v2: [0xbb, 0x64, 0xfa, 0xcc, 0x31, 0xc4, 0xaf, 0x14],
  shared_accounts_route_v2: [0xd1, 0x98, 0x53, 0x93, 0x7c, 0xfe, 0xd8, 0xe9],
};

/** Where the fixed arguments start: shared routes carry an id byte first. */
const ARGS_START: Readonly<Record<RouteKind, number>> = {
  route_v2: 8,
  shared_accounts_route_v2: 9,
};

/** in_amount, quoted_out_amount, slippage, platform fee, positive slippage, then the plan's length. */
const ARGS_LENGTH = 22 + 4;

export interface RoutePositions {
  readonly authority: number;
  readonly source: number;
  readonly destination: number;
  readonly sourceMint: number;
  readonly destinationMint: number;
  readonly sourceTokenProgram: number;
  readonly destinationTokenProgram: number;
  /** route_v2's optional second destination; Jupiter's own address means none. */
  readonly optionalDestination: number | null;
  readonly eventAuthority: number;
  readonly program: number;
}

/** From Jupiter's on-chain IDL, as @voxsol/solana's ROUTE_ACCOUNTS holds them. */
export const ROUTE_POSITIONS: Readonly<Record<RouteKind, RoutePositions>> = {
  route_v2: {
    authority: 0,
    source: 1,
    destination: 2,
    sourceMint: 3,
    destinationMint: 4,
    sourceTokenProgram: 5,
    destinationTokenProgram: 6,
    optionalDestination: 7,
    eventAuthority: 8,
    program: 9,
  },
  shared_accounts_route_v2: {
    authority: 1,
    source: 2,
    destination: 5,
    sourceMint: 6,
    destinationMint: 7,
    sourceTokenProgram: 8,
    destinationTokenProgram: 9,
    optionalDestination: null,
    eventAuthority: 10,
    program: 11,
  },
};

const MIN_ACCOUNTS: Readonly<Record<RouteKind, number>> = {
  route_v2: 10,
  shared_accounts_route_v2: 12,
};

/** The event authority PDA every v2 route names, fixed in the IDL. */
export const JUPITER_EVENT_AUTHORITY = 'D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf' as Address;

export interface RouteArgs {
  readonly kind: RouteKind;
  readonly inAmount: bigint;
  readonly quotedOutAmount: bigint;
  readonly slippageBps: number;
  readonly platformFeeBps: number;
  readonly positiveSlippageBps: number;
}

function startsWith(data: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((byte, index) => data[index] === byte);
}

/** The route's kind and fixed arguments, or null if this is not a v2 route. */
export function readRoute(data: Uint8Array, accountCount: number): RouteArgs | null {
  const kinds: readonly RouteKind[] = ['route_v2', 'shared_accounts_route_v2'];
  const kind = kinds.find((k) => startsWith(data, DISCRIMINATORS[k]));
  if (kind === undefined) {
    return null;
  }
  const start = ARGS_START[kind];
  if (data.length < start + ARGS_LENGTH || accountCount < MIN_ACCOUNTS[kind]) {
    return null;
  }
  return {
    kind,
    inAmount: readU64(data, start),
    quotedOutAmount: readU64(data, start + 8),
    slippageBps: readU16(data, start + 16),
    platformFeeBps: readU16(data, start + 18),
    positiveSlippageBps: readU16(data, start + 20),
  };
}

const BPS = 10_000n;

/**
 * The least the program lets the allowance receive, read as conservatively
 * as @voxsol/solana reads it: the slippage floor first, then the platform
 * fee out of it, each rounded down. Over 10,000 bps leaves no floor: 0.
 */
export function guaranteedOutput(args: RouteArgs): bigint {
  if (args.slippageBps > 10_000 || args.platformFeeBps > 10_000) {
    return 0n;
  }
  const afterSlippage = (args.quotedOutAmount * (BPS - BigInt(args.slippageBps))) / BPS;
  return (afterSlippage * (BPS - BigInt(args.platformFeeBps))) / BPS;
}
