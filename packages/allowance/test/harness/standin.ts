// Builds calls to the swap stand-in (test/programs/swap-standin), loaded at
// Jupiter's program address. It moves tokens the way a swap does: amount_in
// leaves the caller's account, amount_out arrives wherever the instruction
// says. It also runs Jupiter's own route_v2 (route.ts) when the route ends in
// a pool's accounts. It proves what Swig checks on a program it allows; it
// does not prove anything about Jupiter's own program, routes or prices.

import {
  AccountRole,
  generateKeyPairSigner,
  getProgramDerivedAddress,
  lamports,
  type Address,
  type Instruction,
} from '@solana/kit';
import { TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import type { LiteSVM } from 'litesvm';

import { JUPITER_PROGRAM_ADDRESS } from '../../src';
import { OTHER, setTokenAccount, USDC, USDT, WSOL } from './tokens';

export interface Pool {
  readonly authority: Address;
  readonly bump: number;
  readonly accounts: Readonly<Record<Address, Address>>;
  /** Where the program reads how far below its quotes the pool pays now. */
  readonly market: Address;
}

const POOL_DEPTH = 1n << 50n;

export async function makePool(svm: LiteSVM): Promise<Pool> {
  const [authority, bump] = await getProgramDerivedAddress({
    programAddress: JUPITER_PROGRAM_ADDRESS,
    seeds: [new TextEncoder().encode('pool')],
  });
  const accounts: Record<Address, Address> = {};
  for (const mint of [USDC, USDT, WSOL, OTHER]) {
    const at = (await generateKeyPairSigner()).address;
    setTokenAccount(svm, at, mint, authority, POOL_DEPTH);
    accounts[mint] = at;
  }
  const market = (await generateKeyPairSigner()).address;
  const pool = { authority, bump, accounts, market };
  moveMarket(svm, pool, 0);
  return pool;
}

/** From now on the pool pays this much less than it quoted, in basis points. */
export function moveMarket(svm: LiteSVM, { market }: Pool, worseBps: number): void {
  svm.setAccount({
    address: market,
    programAddress: JUPITER_PROGRAM_ADDRESS,
    data: Uint8Array.from([worseBps & 0xff, worseBps >> 8]),
    executable: false,
    lamports: lamports(svm.minimumBalanceForRentExemption(2n)),
    space: 2n,
  });
}

/** What a route_v2 ends in for the stand-in to run it: this pool's side of the swap. */
export function poolFor(pool: Pool, inMint: Address, outMint: Address): Address[] {
  return [pool.authority, poolAccount(pool, inMint), poolAccount(pool, outMint), pool.market];
}

export interface SwapInput {
  readonly pool: Pool;
  /** Signs for the input: the Swig wallet address. */
  readonly user: Address;
  readonly inMint: Address;
  readonly outMint: Address;
  readonly from: Address;
  readonly to: Address;
  readonly amountIn: bigint;
  readonly amountOut: bigint;
  /** Extra accounts, ignored by the program, to make a route-sized instruction. */
  readonly extra?: readonly { address: Address; role: AccountRole }[];
  /** Extra instruction data, ignored, to match a route's data length. */
  readonly padding?: number;
}

function poolAccount(pool: Pool, mint: Address): Address {
  const at = pool.accounts[mint];
  if (at === undefined) {
    throw new Error('No pool account for this mint');
  }
  return at;
}

/** Mode 0 data: the mode byte, two u64 amounts and the pool's bump. */
export const SWAP_DATA_LENGTH = 18;

export function standinSwap(input: SwapInput): Instruction {
  const data = new Uint8Array(SWAP_DATA_LENGTH + (input.padding ?? 0));
  const view = new DataView(data.buffer);
  data[0] = 0;
  view.setBigUint64(1, input.amountIn, true);
  view.setBigUint64(9, input.amountOut, true);
  data[17] = input.pool.bump;
  return {
    programAddress: JUPITER_PROGRAM_ADDRESS,
    accounts: [
      { address: TOKEN_PROGRAM_ADDRESS, role: AccountRole.READONLY },
      { address: input.user, role: AccountRole.READONLY },
      { address: input.from, role: AccountRole.WRITABLE },
      { address: poolAccount(input.pool, input.inMint), role: AccountRole.WRITABLE },
      { address: poolAccount(input.pool, input.outMint), role: AccountRole.WRITABLE },
      { address: input.to, role: AccountRole.WRITABLE },
      { address: input.pool.authority, role: AccountRole.READONLY },
      ...(input.extra ?? []),
    ],
    data,
  };
}

/**
 * Mode 1: the program at Jupiter's address calls `target` itself, passing on
 * every signature it was lent. This is what a hostile or compromised program
 * allowed by the trade role could do with the Swig wallet's signature.
 */
export function throughStandin(target: Instruction): Instruction {
  return {
    programAddress: JUPITER_PROGRAM_ADDRESS,
    accounts: [
      { address: target.programAddress, role: AccountRole.READONLY },
      ...(target.accounts ?? []),
    ],
    data: Uint8Array.from([1, ...(target.data ?? [])]),
  };
}
