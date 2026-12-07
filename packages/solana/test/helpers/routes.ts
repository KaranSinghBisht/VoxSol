import { AccountRole, type Address, type Instruction } from '@solana/kit';
import {
  JUPITER_AGGREGATOR_V6,
  JUPITER_ORDER_ENGINE,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from '../../src/programs';
import { JUPITER_EVENT_AUTHORITY } from '../../src/swap/jupiter-route';
import { hex } from './instructions';
import { addressOf } from './transactions';

const u64 = (value: bigint) =>
  Array.from({ length: 8 }, (_, index) => Number((value >> BigInt(8 * index)) & 0xffn));
const u16 = (value: number) => [value & 0xff, value >> 8];

export interface RouteArgsInput {
  readonly inAmount: bigint;
  readonly quotedOutAmount: bigint;
  readonly slippageBps: number;
  readonly platformFeeBps?: number;
  readonly positiveSlippageBps?: number;
  readonly shared?: boolean;
  /** Bytes after the route plan, which the program would never read. */
  readonly trailing?: readonly number[];
}

/**
 * v2 route data as the IDL lays it out: discriminator, [id], in_amount,
 * quoted_out_amount, slippage_bps, platform_fee_bps, positive_slippage_bps,
 * then a one-step route plan (Swap variant 26, which has no fields; 100% of
 * the input; from token index 0 to 1).
 */
export function routeV2Data(args: RouteArgsInput): Uint8Array {
  return Uint8Array.from([
    ...hex(args.shared === true ? 'd19853937cfed8e9' : 'bb64facc31c4af14'),
    ...(args.shared === true ? [3] : []),
    ...u64(args.inAmount),
    ...u64(args.quotedOutAmount),
    ...u16(args.slippageBps),
    ...u16(args.platformFeeBps ?? 0),
    ...u16(args.positiveSlippageBps ?? 0),
    ...[1, 0, 0, 0, 26, 0x10, 0x27, 0, 1],
    ...(args.trailing ?? []),
  ]);
}

export interface RouteParties {
  readonly authority: Address;
  readonly source: Address;
  readonly destination: Address;
  readonly sourceMint: Address;
  readonly destinationMint: Address;
  /** route_v2's optional destination; the program's own address means none. */
  readonly optionalDestination?: Address;
}

const pool = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    address: addressOf(110 + index),
    role: AccountRole.WRITABLE,
  }));

/** A route_v2 instruction with the IDL's ten named accounts, then two pool accounts. */
export function routeV2(parties: RouteParties, args: RouteArgsInput): Instruction {
  return {
    programAddress: JUPITER_AGGREGATOR_V6,
    accounts: [
      { address: parties.authority, role: AccountRole.READONLY_SIGNER },
      { address: parties.source, role: AccountRole.WRITABLE },
      { address: parties.destination, role: AccountRole.WRITABLE },
      { address: parties.sourceMint, role: AccountRole.READONLY },
      { address: parties.destinationMint, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
      { address: parties.optionalDestination ?? JUPITER_AGGREGATOR_V6, role: AccountRole.READONLY },
      { address: JUPITER_EVENT_AUTHORITY, role: AccountRole.READONLY },
      { address: JUPITER_AGGREGATOR_V6, role: AccountRole.READONLY },
      ...pool(2),
    ],
    data: routeV2Data({ ...args, shared: false }),
  };
}

/** A shared_accounts_route_v2 instruction with its twelve named accounts and two pool accounts. */
export function sharedRouteV2(parties: RouteParties, args: RouteArgsInput): Instruction {
  return {
    programAddress: JUPITER_AGGREGATOR_V6,
    accounts: [
      { address: addressOf(120), role: AccountRole.READONLY },
      { address: parties.authority, role: AccountRole.READONLY_SIGNER },
      { address: parties.source, role: AccountRole.WRITABLE },
      { address: addressOf(121), role: AccountRole.WRITABLE },
      { address: addressOf(122), role: AccountRole.WRITABLE },
      { address: parties.destination, role: AccountRole.WRITABLE },
      { address: parties.sourceMint, role: AccountRole.READONLY },
      { address: parties.destinationMint, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
      { address: JUPITER_EVENT_AUTHORITY, role: AccountRole.READONLY },
      { address: JUPITER_AGGREGATOR_V6, role: AccountRole.READONLY },
      ...pool(2),
    ],
    data: routeV2Data({ ...args, shared: true }),
  };
}

export interface FillParties {
  readonly taker: Address;
  readonly maker: Address;
  /** The taker's input token account, or the order engine's address for native SOL. */
  readonly takerInput: Address;
  readonly takerOutput: Address;
  readonly inputMint: Address;
  readonly outputMint: Address;
}

/** A side the program's own address stands for ("none") is read-only, as programs must be. */
const sideRole = (address: Address) =>
  address === JUPITER_ORDER_ENGINE ? AccountRole.READONLY : AccountRole.WRITABLE;

/** A JupiterZ fill in the order engine IDL's account order, with Jupiter's 5-byte trailer. */
export function fillInstruction(
  parties: FillParties,
  amounts: { readonly input: bigint; readonly output: bigint },
): Instruction {
  return {
    programAddress: JUPITER_ORDER_ENGINE,
    accounts: [
      { address: parties.taker, role: AccountRole.WRITABLE_SIGNER },
      { address: parties.maker, role: AccountRole.WRITABLE_SIGNER },
      { address: parties.takerInput, role: sideRole(parties.takerInput) },
      { address: addressOf(123), role: AccountRole.WRITABLE },
      { address: parties.takerOutput, role: sideRole(parties.takerOutput) },
      { address: JUPITER_ORDER_ENGINE, role: AccountRole.READONLY },
      { address: parties.inputMint, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
      { address: parties.outputMint, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
      { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
    ],
    data: Uint8Array.from([
      ...hex('a860b7a35c0a28a0'),
      ...u64(amounts.input),
      ...u64(amounts.output),
      ...u64(4_000_000_000n),
      ...[10, 0, 0, 0, 0],
    ]),
  };
}
