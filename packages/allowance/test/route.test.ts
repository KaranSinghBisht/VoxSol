// The local route reader: the fixed arguments read from the front of a v2
// route, and the minimum output read as conservatively as @voxsol/solana
// reads it.

import { describe, expect, it } from 'vitest';

import { guaranteedOutput, readRoute, type RouteArgs } from '../src/check/route';

const ARGS: RouteArgs = {
  kind: 'route_v2',
  inAmount: 2_000_000n,
  quotedOutAmount: 1_990_000n,
  slippageBps: 50,
  platformFeeBps: 0,
  positiveSlippageBps: 0,
};

describe('guaranteedOutput', () => {
  it('takes the slippage, then the platform fee, each rounded down', () => {
    expect(guaranteedOutput(ARGS)).toBe(1_980_050n);
    expect(guaranteedOutput({ ...ARGS, platformFeeBps: 10 })).toBe(1_978_069n);
  });

  it('leaves no floor for rates over 100%, never a negative or a flipped one', () => {
    expect(guaranteedOutput({ ...ARGS, slippageBps: 10_001 })).toBe(0n);
    expect(guaranteedOutput({ ...ARGS, slippageBps: 20_000, platformFeeBps: 20_000 })).toBe(0n);
  });
});

describe('readRoute', () => {
  it('refuses data too short for the fixed arguments, or too few accounts', () => {
    const disc = [0xbb, 0x64, 0xfa, 0xcc, 0x31, 0xc4, 0xaf, 0x14];
    const full = Uint8Array.from([...disc, ...new Array<number>(26).fill(0)]);
    expect(readRoute(full, 10)).toMatchObject({ kind: 'route_v2', inAmount: 0n });
    expect(readRoute(full.subarray(0, 33), 10)).toBeNull();
    expect(readRoute(full, 9)).toBeNull();
  });
});
