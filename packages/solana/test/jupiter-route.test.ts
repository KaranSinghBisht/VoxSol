import type { Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { associatedTokenAddress } from '../src/observe/index';
import { JUPITER_AGGREGATOR_V6, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../src/programs';
import {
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
  {
    // Not landed: an order Jupiter returned on 11 Dec 2026, unsigned, for a wallet of Binance's.
    // Its first step goes through an exchange (0xd6) newer than the IDL the others were read with,
    // and it names the program authority where the event authority was.
    signature: 'an order of 11 Dec 2026',
    kind: 'jupiter.shared_accounts_route_v2' as RouteKind,
    signer: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
    data: 'd19853937cfed8e90880841e0000000000018a1e000000000016000000000004000000d6102700019cd71d01021a102702041a39090104',
    accounts: [
      'HFqp6ErWHY6Uzhj8rFyjYuDya2mXUpYEk8VW75K9PSiY',
      '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
      'FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B',
      '5SPztfEn1VAaWDBAXjQKwVrGbr6e8g3F6JJnUc9eCuSe',
      '3saCCUgPAZFXvZXFyFi8ce8LYmSx7pbi7gGEWfi4ptyF',
      'TB5FCqbNsnuLQgEjUuPaT9qtVPTT4U1A8rvi7qzEj2M',
      'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
      'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      'HFqp6ErWHY6Uzhj8rFyjYuDya2mXUpYEk8VW75K9PSiY',
      'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
    ],
    args: {
      inAmount: 2_000_000n,
      quotedOutAmount: 2_001_409n,
      slippageBps: 22,
      platformFeeBps: 0,
      positiveSlippageBps: 0,
    },
  },
] as const;

describe('parseRouteArgs on real routes', () => {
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
      expect(account(position.program)).toBe(JUPITER_AGGREGATOR_V6);
      expect([TOKEN_PROGRAM, TOKEN_2022_PROGRAM]).toContain(account(position.sourceTokenProgram));
    },
  );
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

  it('reads a route through an exchange nobody here has heard of', () => {
    const data = routeV2Data(args);
    data[34] = 250;
    expect(parseRouteArgs('jupiter.route_v2', data)).toMatchObject(args);
  });

  it.each([false, true])('refuses a route plan with no steps (shared: %s)', (shared) => {
    const data = routeV2Data({ ...args, shared });
    data[shared ? 31 : 30] = 0;
    const kind: RouteKind = shared ? 'jupiter.shared_accounts_route_v2' : 'jupiter.route_v2';
    expect(parseRouteArgs(kind, data)).toBeNull();
  });

  it('refuses data that stops before the route plan', () => {
    expect(parseRouteArgs('jupiter.route_v2', routeV2Data(args).slice(0, 33))).toBeNull();
  });

  it('refuses a route plan that claims more steps than the data holds', () => {
    const data = routeV2Data(args);
    data[30] = 2;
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
