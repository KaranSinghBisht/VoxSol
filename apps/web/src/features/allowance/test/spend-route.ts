import type { Address } from '@solana/kit';
import { JUPITER_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS } from '@voxsol/allowance';
import type { RouteInstruction } from '../gate/spend-types';

/** Jupiter's event authority. The route names it; nothing here checks the address. */
const EVENT_AUTHORITY = 'D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf' as Address;
const ROUTE_V2 = 'bb64facc31c4af14';

function bytesOf(hex: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hex.length; i += 2) out.push(Number.parseInt(hex.slice(i, i + 2), 16));
  return out;
}

function u64(value: bigint): number[] {
  return Array.from({ length: 8 }, (_, index) => Number((value >> BigInt(8 * index)) & 0xffn));
}

function u16(value: number): number[] {
  return [value & 0xff, value >> 8];
}

export interface SpendRoute {
  readonly wallet: Address;
  readonly source: Address;
  readonly destination: Address;
  readonly sourceMint: Address;
  readonly destinationMint: Address;
  readonly inAmount: bigint;
  readonly quotedOutAmount: bigint;
}

/**
 * A route_v2 instruction in the layout the allowance check reads. The
 * authority is not marked a signer: the device key is the transaction's
 * only signer. These bytes are judged. LiteSVM's stand-in does not run them.
 */
export function routeInstruction(route: SpendRoute): RouteInstruction {
  const named = [
    { address: route.wallet, isSigner: false, isWritable: false },
    { address: route.source, isSigner: false, isWritable: true },
    { address: route.destination, isSigner: false, isWritable: true },
    { address: route.sourceMint, isSigner: false, isWritable: false },
    { address: route.destinationMint, isSigner: false, isWritable: false },
    { address: TOKEN_PROGRAM_ADDRESS, isSigner: false, isWritable: false },
    { address: TOKEN_PROGRAM_ADDRESS, isSigner: false, isWritable: false },
    { address: JUPITER_PROGRAM_ADDRESS, isSigner: false, isWritable: false },
    { address: EVENT_AUTHORITY, isSigner: false, isWritable: false },
    { address: JUPITER_PROGRAM_ADDRESS, isSigner: false, isWritable: false },
  ];
  return {
    programAddress: JUPITER_PROGRAM_ADDRESS,
    accounts: named,
    data: Uint8Array.from([
      ...bytesOf(ROUTE_V2),
      ...u64(route.inAmount),
      ...u64(route.quotedOutAmount),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      1,
      0,
      0,
      0,
      26,
      0x10,
      0x27,
      0,
      1,
    ]),
  };
}
