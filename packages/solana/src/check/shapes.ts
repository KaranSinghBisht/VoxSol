import type { Address } from '@solana/kit';
import type { AccountRef } from '../decode/types';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  JUPITER_AGGREGATOR_V6,
  JUPITER_ORDER_ENGINE,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from '../programs';

/** Every instruction the checker can recognize. Anything else is refused. */
export const INSTRUCTION_KINDS = [
  'compute_budget.set_compute_unit_limit',
  'compute_budget.set_compute_unit_price',
  'system.transfer',
  'token.transfer_checked',
  'token.sync_native',
  'token.close_account',
  'token_2022.transfer_checked',
  'associated_token.create_idempotent',
  'jupiter.route',
  'jupiter.shared_accounts_route',
  'jupiter.route_v2',
  'jupiter.shared_accounts_route_v2',
  'order_engine.fill',
] as const;

export type InstructionKind = (typeof INSTRUCTION_KINDS)[number];

type Length = { readonly exactly: number } | { readonly atLeast: number };

/**
 * How to recognize one instruction: the bytes its data starts with, and how
 * long its data and account list are. Lengths are exact wherever the layout
 * is fixed, so trailing bytes or an extra account (a multisig signer, a
 * transfer hook's accounts) make it unrecognized, and so refused.
 */
interface Shape {
  readonly kind: InstructionKind;
  readonly discriminator: readonly number[];
  readonly data: Length;
  readonly accounts: Length;
  /** Accounts that must be one exact address, by position. */
  readonly fixed?: readonly (readonly [number, Address])[];
}

/** The Rent sysvar, which SyncNative may name after the account it syncs. */
const RENT_SYSVAR = 'SysvarRent111111111111111111111111111111111' as Address;

/** The 8-byte Anchor discriminator, written as the hex the IDL's bytes spell. */
function anchor(hex: string): number[] {
  return Array.from({ length: 8 }, (_, index) =>
    Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16),
  );
}

const exactly = (count: number): Length => ({ exactly: count });
const atLeast = (count: number): Length => ({ atLeast: count });

/** TransferChecked: u8 12, u64 amount, u8 decimals; source, mint, destination, owner. */
const transferChecked = (kind: InstructionKind): Shape => ({
  kind,
  discriminator: [12],
  data: exactly(10),
  accounts: exactly(4),
});

/**
 * The recognizable instructions of each program. Sources, checked 7 Dec 2026,
 * are listed in README.md: the program clients for System, Token, Token-2022,
 * Associated Token and Compute Budget; Jupiter's on-chain IDL for the
 * aggregator; the order engine IDL in jup-ag/rfq-webhook-toolkit.
 */
const SHAPES: ReadonlyMap<Address, readonly Shape[]> = new Map([
  [
    COMPUTE_BUDGET_PROGRAM,
    [
      // SetComputeUnitLimit: u8 2, u32 units. SetComputeUnitPrice: u8 3, u64 micro-lamports.
      {
        kind: 'compute_budget.set_compute_unit_limit',
        discriminator: [2],
        data: exactly(5),
        accounts: exactly(0),
      },
      {
        kind: 'compute_budget.set_compute_unit_price',
        discriminator: [3],
        data: exactly(9),
        accounts: exactly(0),
      },
    ],
  ],
  [
    SYSTEM_PROGRAM,
    // Transfer: u32 2, u64 lamports; from (signer), to.
    [
      {
        kind: 'system.transfer',
        discriminator: [2, 0, 0, 0],
        data: exactly(12),
        accounts: exactly(2),
      },
    ],
  ],
  [
    TOKEN_PROGRAM,
    [
      transferChecked('token.transfer_checked'),
      // SyncNative: u8 17; the wrapped SOL account, and since p-token optionally the Rent sysvar.
      { kind: 'token.sync_native', discriminator: [17], data: exactly(1), accounts: exactly(1) },
      {
        kind: 'token.sync_native',
        discriminator: [17],
        data: exactly(1),
        accounts: exactly(2),
        fixed: [[1, RENT_SYSVAR]],
      },
      // CloseAccount: u8 9; account, destination, owner.
      { kind: 'token.close_account', discriminator: [9], data: exactly(1), accounts: exactly(3) },
    ],
  ],
  [TOKEN_2022_PROGRAM, [transferChecked('token_2022.transfer_checked')]],
  [
    ASSOCIATED_TOKEN_PROGRAM,
    // CreateIdempotent: u8 1; payer, account, owner, mint, System, token program.
    [
      {
        kind: 'associated_token.create_idempotent',
        discriminator: [1],
        data: exactly(1),
        accounts: exactly(6),
      },
    ],
  ],
  [
    JUPITER_AGGREGATOR_V6,
    // ExactIn routes only. Each takes its named accounts, then the route's accounts.
    [
      {
        kind: 'jupiter.route',
        discriminator: anchor('e517cb977ae3ad2a'),
        data: atLeast(8),
        accounts: atLeast(9),
      },
      {
        kind: 'jupiter.shared_accounts_route',
        discriminator: anchor('c1209b3341d69c81'),
        data: atLeast(8),
        accounts: atLeast(13),
      },
      {
        kind: 'jupiter.route_v2',
        discriminator: anchor('bb64facc31c4af14'),
        data: atLeast(8),
        accounts: atLeast(10),
      },
      {
        kind: 'jupiter.shared_accounts_route_v2',
        discriminator: anchor('d19853937cfed8e9'),
        data: atLeast(8),
        accounts: atLeast(12),
      },
    ],
  ],
  [
    JUPITER_ORDER_ENGINE,
    // fill(input_amount u64, output_amount u64, expire_at i64) with its 11 accounts.
    [
      {
        kind: 'order_engine.fill',
        discriminator: anchor('a860b7a35c0a28a0'),
        data: exactly(32),
        accounts: exactly(11),
      },
    ],
  ],
]);

function fits(length: Length, actual: number): boolean {
  return 'exactly' in length ? actual === length.exactly : actual >= length.atLeast;
}

function startsWith(data: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.length <= data.length && prefix.every((byte, index) => data[index] === byte);
}

/** True for a program the checker has any shapes for. */
export function isKnownProgram(program: Address): boolean {
  return SHAPES.has(program);
}

function matches(shape: Shape, data: Uint8Array, accounts: readonly AccountRef[]): boolean {
  return (
    startsWith(data, shape.discriminator) &&
    fits(shape.data, data.length) &&
    fits(shape.accounts, accounts.length) &&
    (shape.fixed ?? []).every(([index, address]) => accounts[index]?.address === address)
  );
}

/**
 * The kind of a top-level instruction, or null when its program is known but
 * the instruction is not one of the shapes above.
 */
export function identifyInstruction(
  program: Address,
  data: Uint8Array,
  accounts: readonly AccountRef[],
): InstructionKind | null {
  return SHAPES.get(program)?.find((shape) => matches(shape, data, accounts))?.kind ?? null;
}
