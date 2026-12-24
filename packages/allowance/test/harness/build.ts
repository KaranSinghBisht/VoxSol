// A Jupiter /build answer in the shape @voxsol/solana's client returns
// (Build.instructions and Build.addressLookupTables), made from the swap
// stand-in's own plain instruction, for what Swig allows. That is not a v2
// route, so the browser's check refuses it (as it should): where the check
// matters too, the tests use `route` (route.ts) over the stand-in's pool.

import { AccountRole, address, type Address, type Instruction } from '@solana/kit';
import type { LiteSVM } from 'litesvm';

import type { TradeInput } from '../../src';
import { setLookupTable } from './lookup';
import { standinSwap, type Pool } from './standin';

type BuildInstruction = TradeInput['instructions']['swap'];

const SIGNER_ROLES: readonly AccountRole[] = [
  AccountRole.READONLY_SIGNER,
  AccountRole.WRITABLE_SIGNER,
];
const WRITABLE_ROLES: readonly AccountRole[] = [AccountRole.WRITABLE, AccountRole.WRITABLE_SIGNER];

/** A Kit instruction as Jupiter's client hands it over; `signers` are marked as signers. */
export function asBuildInstruction(
  ix: Instruction,
  signers: readonly Address[] = [],
): BuildInstruction {
  return {
    programAddress: ix.programAddress,
    accounts: (ix.accounts ?? []).map((meta) => ({
      address: meta.address,
      isSigner: signers.includes(meta.address) || SIGNER_ROLES.includes(meta.role),
      isWritable: WRITABLE_ROLES.includes(meta.role),
    })),
    data: Uint8Array.from(ix.data ?? []),
  };
}

export const TABLE = address('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU');

export interface StandinBuild {
  readonly instructions: TradeInput['instructions'];
  readonly addressLookupTables: Record<string, Address[]>;
}

export interface StandinSwap {
  readonly svm: LiteSVM;
  readonly pool: Pool;
  readonly wallet: Address;
  readonly inMint: Address;
  readonly outMint: Address;
  readonly from: Address;
  readonly to: Address;
  readonly amount: bigint;
}

/** A one-hop stand-in swap with the pool's accounts in a lookup table, as /build would return it. */
export function standinBuild(s: StandinSwap): StandinBuild {
  const swap = standinSwap({
    pool: s.pool,
    user: s.wallet,
    inMint: s.inMint,
    outMint: s.outMint,
    from: s.from,
    to: s.to,
    amountIn: s.amount,
    amountOut: s.amount,
  });
  const shared = (swap.accounts ?? [])
    .map((meta) => meta.address)
    .filter((at) => ![s.wallet, s.from, s.to].includes(at));
  const tables = setLookupTable(s.svm, TABLE, [...new Set(shared)]);
  return {
    instructions: {
      setup: [],
      swap: asBuildInstruction(swap, [s.wallet]),
      cleanup: null,
      other: [],
    },
    addressLookupTables: Object.fromEntries(
      Object.entries(tables).map(([at, list]) => [at, [...list]]),
    ),
  };
}
