import type { Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { associatedTokenAddress } from '../src/observe/index';
import { JUPITER_AGGREGATOR_V6, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../src/programs';
import {
  JUPITER_EVENT_AUTHORITY,
  ROUTE_ACCOUNTS,
  guaranteedOutput,
  parseRouteArgs,
  type RouteKind,
} from '../src/swap/jupiter-route';
import { routeV2Data } from './helpers/routes';

const fromHex = (text: string) =>
  Uint8Array.from(text.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));

/**
 * Route instructions from landed mainnet transactions, read on 7 Dec 2026
 * from the public RPC (getTransaction). `accounts` are the instruction's
 * first twelve accounts, lookup tables resolved.
 */
const MAINNET = [
  {
    signature:
      '5RRZmRxsGNxPSLuBEXLAfUUYrSZg7xJb8mimMyJXWJ2LEo5HM4hBttG5EdaJ7rvLXKu1ApjMMfEKprYk2NDTX59W',
    kind: 'jupiter.route_v2' as RouteKind,
    signer: 'HBuierUvdrgQG8sfXcWgBG7MrcARc5fpRyftKpZRYAui',
    data: 'bb64facc31c4af1480c3c9010000000036de6553bd000000d0073200000001000000bf010110270001',
    accounts: [
      'HBuierUvdrgQG8sfXcWgBG7MrcARc5fpRyftKpZRYAui',
      '6XNQ18T8P9vkHpXztrDNip2WgJvKWh7P7TV7WehLfkGd',
      'B31b2c3AJpEzdRHXTMVURZExjAr94X9k2mUPLm8xvcVx',
      'So11111111111111111111111111111111111111112',
      '4EVRDHa8mN12ooQMS24nAk6ffYNsvNBRfEnLQs3jpump',
      'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
      'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
      'D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf',
      'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
    ],
    args: {
      inAmount: 30_000_000n,
      quotedOutAmount: 813_148_003_894n,
      slippageBps: 2000,
      platformFeeBps: 50,
      positiveSlippageBps: 0,
    },
  },
  {
    signature:
      'CSGTyCY5MhW7TBQRxBeLqcD2RV6woePbhLouB4UTLVp3mpFijyMmmK2EYfpum8keqvtwtJLfJzE8QaHUDKfDLZV',
    kind: 'jupiter.shared_accounts_route_v2' as RouteKind,
    signer: '2FRP183tjNZjjsG6StSrQnQ1mEs92JGk2pwg8JZF4975',
    data: 'd19853937cfed8e90bc85d0c06000000003e35d77313530000cd000a000000040000001a8c240001d500102701031a840200032e10270304',
    accounts: [
      'HU23r7UoZbqTUuh3vA7emAGztFtqwTeVips789vqxxBw',
      '2FRP183tjNZjjsG6StSrQnQ1mEs92JGk2pwg8JZF4975',
      'HvBajca2J1AVrCX9Aufq4vSdR1PJnmx6GhtbJMvU2WXb',
      '9j4HWM5Q62eAkhff6tnW9u4yS2fhkJV3gMe6cdzQU9V1',
      '3LFB1oM1E1JNh1PkUD2iBDCrpmbtCLS6bYfrFhuuJCNb',
      '3EcFvZAypRyqrJxGk4yhhyKscgjS9mxwWijkaGwco7B4',
      'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
      'HKJHsYJHMVK5VRyHHk5GhvzY9tBAAtPvDkZfDH6RLDTd',
      'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      'D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf',
      'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
    ],
    args: {
      inAmount: 101_473_736n,
      quotedOutAmount: 91_343_012_967_742n,
      slippageBps: 205,
      platformFeeBps: 10,
      positiveSlippageBps: 0,
    },
  },
] as const;

describe('parseRouteArgs on landed mainnet routes', () => {
  it.each(MAINNET)('reads $kind in $signature', (fixture) => {
    expect(parseRouteArgs(fixture.kind, fromHex(fixture.data))).toEqual(fixture.args);
  });

  it.each(MAINNET)(
    'finds the user’s accounts where the IDL says, in $signature',
    async (fixture) => {
      const position = ROUTE_ACCOUNTS[fixture.kind];
      const account = (index: number) => fixture.accounts[index] as Address;
      const signer = fixture.signer as Address;
      const tokenProgramOf = (index: number) => account(index);
      expect(account(position.authority)).toBe(signer);
      expect(account(position.source)).toBe(
        await associatedTokenAddress(
          signer,
          account(position.sourceMint),
          tokenProgramOf(position.sourceTokenProgram),
        ),
      );
      expect(account(position.destination)).toBe(
        await associatedTokenAddress(
          signer,
          account(position.destinationMint),
          tokenProgramOf(position.destinationTokenProgram),
        ),
      );
      expect(account(position.eventAuthority)).toBe(JUPITER_EVENT_AUTHORITY);
      expect(account(position.program)).toBe(JUPITER_AGGREGATOR_V6);
      expect([TOKEN_PROGRAM, TOKEN_2022_PROGRAM]).toContain(account(position.sourceTokenProgram));
    },
  );

  it.each(MAINNET)('refuses $kind with one byte added after the route plan', (fixture) => {
    const data = Uint8Array.from([...fromHex(fixture.data), 0]);
    expect(parseRouteArgs(fixture.kind, data)).toBeNull();
  });

  it.each(MAINNET)('refuses $kind cut one byte short', (fixture) => {
    const data = fromHex(fixture.data).slice(0, -1);
    expect(parseRouteArgs(fixture.kind, data)).toBeNull();
  });
});

describe('parseRouteArgs', () => {
  const args = { inAmount: 5n, quotedOutAmount: 1_000n, slippageBps: 50 };

  it.each([false, true])('reads a route built to the IDL layout (shared: %s)', (shared) => {
    const kind: RouteKind = shared ? 'jupiter.shared_accounts_route_v2' : 'jupiter.route_v2';
    expect(
      parseRouteArgs(
        kind,
        routeV2Data({ ...args, shared, platformFeeBps: 7, positiveSlippageBps: 3 }),
      ),
    ).toEqual({
      ...args,
      platformFeeBps: 7,
      positiveSlippageBps: 3,
    });
  });

  it('refuses an unknown swap variant in the route plan', () => {
    const data = routeV2Data(args);
    data[34] = 250;
    expect(parseRouteArgs('jupiter.route_v2', data)).toBeNull();
  });

  it('refuses a route plan that claims more steps than the data holds', () => {
    const data = routeV2Data(args);
    data[30] = 200;
    expect(parseRouteArgs('jupiter.route_v2', data)).toBeNull();
  });

  it('reads the shared route’s id byte as the id, not as part of the amount', () => {
    const data = routeV2Data({ ...args, shared: true });
    expect(parseRouteArgs('jupiter.route_v2', data)).toBeNull();
  });
});

describe('guaranteedOutput: the conservative on-chain floor', () => {
  it('takes the slippage off the quote, then the platform fee, rounding down each time', () => {
    // floor(1,000,000 × 9,950 / 10,000) = 995,000; floor(995,000 × 9,990 / 10,000) = 994,005.
    expect(
      guaranteedOutput({
        inAmount: 1n,
        quotedOutAmount: 1_000_000n,
        slippageBps: 50,
        platformFeeBps: 10,
        positiveSlippageBps: 0,
      }),
    ).toBe(994_005n);
  });

  it.each([
    ['a quote of 0', { quotedOutAmount: 0n, slippageBps: 50 }],
    ['10,000 bps of slippage', { quotedOutAmount: 1_000_000n, slippageBps: 10_000 }],
    ['more than 10,000 bps of slippage', { quotedOutAmount: 1_000_000n, slippageBps: 10_001 }],
  ])('is 0 for %s', (_label, parts) => {
    expect(
      guaranteedOutput({ inAmount: 1n, platformFeeBps: 0, positiveSlippageBps: 0, ...parts }),
    ).toBe(0n);
  });

  it('is 0 for a platform fee above 10,000 bps', () => {
    expect(
      guaranteedOutput({
        inAmount: 1n,
        quotedOutAmount: 1_000_000n,
        slippageBps: 0,
        platformFeeBps: 10_001,
        positiveSlippageBps: 0,
      }),
    ).toBe(0n);
  });
});

describe('parseRouteArgs: route plans with every shape the schema uses', () => {
  const head = routeV2Data({ inAmount: 1n, quotedOutAmount: 1n, slippageBps: 0 }).slice(0, 30);
  const u32 = (value: number) => [value & 0xff, (value >> 8) & 0xff, 0, 0];
  /** A route_v2 whose plan is the given steps, each `swap` bytes then 100% from token 0 to 1. */
  const withPlan = (...swaps: number[][]) =>
    Uint8Array.from([
      ...head,
      ...u32(swaps.length),
      ...swaps.flatMap((swap) => [...swap, 0x10, 0x27, 0, 1]),
    ]);
  const zeros = (count: number) => new Array<number>(count).fill(0);
  const parses = (data: Uint8Array) => parseRouteArgs('jupiter.route_v2', data) !== null;

  it('parses a fixed array of u64s (Swap variant 123)', () => {
    expect(parses(withPlan([123, ...zeros(5 * 8), ...zeros(8)]))).toBe(true);
  });

  it('parses fixed byte arrays and a bool (Swap variant 185)', () => {
    expect(parses(withPlan([185, ...zeros(8), ...zeros(32), ...zeros(16), 1]))).toBe(true);
  });

  it('parses nesting nine deep: a DynamicV1 candidate carrying remaining-accounts info', () => {
    // Swap 111 (DynamicV1): one CandidateSwap of variant 10 (bool, Some(RemainingAccountsInfo
    // with one slice)), then best_position None.
    const candidate = [10, 1, 1, ...u32(1), 2, 3];
    expect(parses(withPlan([111, ...u32(1), ...candidate, 0]))).toBe(true);
  });

  it('refuses a bool that is neither 0 nor 1', () => {
    expect(parses(withPlan([8, 1]))).toBe(true);
    expect(parses(withPlan([8, 7]))).toBe(false);
  });

  it('refuses an option tag that is neither 0 nor 1', () => {
    // Followed by an empty RemainingAccountsInfo, so tag 2 read as "some" would parse to the end.
    expect(parses(withPlan([47, 0, 0]))).toBe(true);
    expect(parses(withPlan([47, 0, 1, 0, 0, 0, 0]))).toBe(true);
    expect(parses(withPlan([47, 0, 2, 0, 0, 0, 0]))).toBe(false);
  });
});
