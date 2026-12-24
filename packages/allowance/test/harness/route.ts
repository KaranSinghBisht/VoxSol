// Jupiter v2 routes laid out as the IDL lays them out (the same layout
// @voxsol/solana's tests use), for the browser check's tests. The stand-in at
// Jupiter's address runs a route_v2 whose pools are one of its own (`poolFor`
// in standin.ts); any other route is only ever judged.

import { AccountRole, type Address, type Instruction } from '@solana/kit';

import { JUPITER_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS } from '../../src';
import { routeAddresses } from './lookup';

export const JUPITER_EVENT_AUTHORITY = 'D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf' as Address;
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' as Address;

const u64 = (value: bigint) =>
  Array.from({ length: 8 }, (_, index) => Number((value >> BigInt(8 * index)) & 0xffn));
const u16 = (value: number) => [value & 0xff, value >> 8];
const hex = (text: string) =>
  Array.from({ length: text.length / 2 }, (_, i) =>
    Number.parseInt(text.slice(i * 2, i * 2 + 2), 16),
  );

export interface RouteFields {
  shared: boolean;
  discriminator: string;
  authority: Address;
  /** Whether the authority is marked as a signer, as Jupiter marks the taker. */
  authoritySigns: boolean;
  source: Address;
  destination: Address;
  sourceMint: Address;
  destinationMint: Address;
  sourceTokenProgram: Address;
  destinationTokenProgram: Address;
  optionalDestination: Address;
  eventAuthority: Address;
  /** The program account the route names last among its named accounts. */
  programAccount: Address;
  inAmount: bigint;
  quotedOutAmount: bigint;
  slippageBps: number;
  platformFeeBps: number;
  positiveSlippageBps: number;
  /** Pool, vault and oracle accounts after the named ones. */
  pools: Address[];
}

export const ROUTE_V2 = 'bb64facc31c4af14';
export const SHARED_ROUTE_V2 = 'd19853937cfed8e9';
/** Jupiter's v1 `route`: not accepted. */
export const ROUTE_V1 = 'e517cb977ae3ad2a';
export { TOKEN_2022 };

export function routePools(count = 6): Address[] {
  return routeAddresses(count, 91);
}

function data(f: RouteFields): Uint8Array {
  return Uint8Array.from([
    ...hex(f.discriminator),
    ...(f.shared ? [3] : []),
    ...u64(f.inAmount),
    ...u64(f.quotedOutAmount),
    ...u16(f.slippageBps),
    ...u16(f.platformFeeBps),
    ...u16(f.positiveSlippageBps),
    // A one-step route plan: Swap variant 26 (no fields), 100%, token 0 to 1.
    ...[1, 0, 0, 0, 26, 0x10, 0x27, 0, 1],
  ]);
}

const ro = (address: Address) => ({ address, role: AccountRole.READONLY });
const rw = (address: Address) => ({ address, role: AccountRole.WRITABLE });
const taker = (f: RouteFields) => ({
  address: f.authority,
  role: f.authoritySigns ? AccountRole.READONLY_SIGNER : AccountRole.READONLY,
});

/** A route_v2 (or, with `shared`, a shared_accounts_route_v2) instruction. */
export function route(f: RouteFields): Instruction {
  const pools = f.pools.map(rw);
  const named = f.shared
    ? [
        ro(f.pools[0] ?? f.eventAuthority),
        taker(f),
        rw(f.source),
        rw(f.pools[1] ?? f.eventAuthority),
        rw(f.pools[2] ?? f.eventAuthority),
        rw(f.destination),
        ro(f.sourceMint),
        ro(f.destinationMint),
        ro(f.sourceTokenProgram),
        ro(f.destinationTokenProgram),
        ro(f.eventAuthority),
        ro(f.programAccount),
      ]
    : [
        taker(f),
        rw(f.source),
        rw(f.destination),
        ro(f.sourceMint),
        ro(f.destinationMint),
        ro(f.sourceTokenProgram),
        ro(f.destinationTokenProgram),
        ro(f.optionalDestination),
        ro(f.eventAuthority),
        ro(f.programAccount),
      ];
  return {
    programAddress: JUPITER_PROGRAM_ADDRESS,
    accounts: [...named, ...(f.shared ? pools.slice(3) : pools)],
    data: data(f),
  };
}

export function defaultRoute(parties: {
  wallet: Address;
  source: Address;
  destination: Address;
  sourceMint: Address;
  destinationMint: Address;
}): RouteFields {
  return {
    shared: false,
    discriminator: ROUTE_V2,
    authority: parties.wallet,
    authoritySigns: true,
    source: parties.source,
    destination: parties.destination,
    sourceMint: parties.sourceMint,
    destinationMint: parties.destinationMint,
    sourceTokenProgram: TOKEN_PROGRAM_ADDRESS,
    destinationTokenProgram: TOKEN_PROGRAM_ADDRESS,
    optionalDestination: JUPITER_PROGRAM_ADDRESS,
    eventAuthority: JUPITER_EVENT_AUTHORITY,
    programAccount: JUPITER_PROGRAM_ADDRESS,
    inAmount: 2_000_000n,
    quotedOutAmount: 1_990_000n,
    slippageBps: 50,
    platformFeeBps: 0,
    positiveSlippageBps: 0,
    pools: routePools(),
  };
}
