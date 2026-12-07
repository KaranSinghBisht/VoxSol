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

type Length = { readonly exactly: number } | { readonly atLeast: number; readonly atMost?: number };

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
  /** A further rule on the data, such as a fee field that must be zero. */
  readonly dataRule?: (data: Uint8Array) => boolean;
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
const between = (low: number, high: number): Length => ({ atLeast: low, atMost: high });

/**
 * A JupiterZ fill's data: the 8-byte discriminator, input_amount, output_amount
 * and expire_at (u64, u64, i64), then a 5-byte trailer the program doesn't
 * read: fee_bps (u16), flags (u8: bit 0 set is exact-out), integrator_fee_bps
 * (u16). VoxSol takes no fee and only swaps exact-in, so the integrator fee
 * must be 0 and bit 0 clear.
 */
const FILL_DATA_LENGTH = 37;
function isFeeFreeExactInFill(data: Uint8Array): boolean {
  const flags = data[34] ?? 0xff;
  return (flags & 1) === 0 && data[35] === 0 && data[36] === 0;
}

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
    // fill with its 11 named accounts, and the temporary wrapped SOL account
    // the program takes from its remaining accounts when it unwraps SOL.
    [
      {
        kind: 'order_engine.fill',
        discriminator: anchor('a860b7a35c0a28a0'),
        data: exactly(FILL_DATA_LENGTH),
        accounts: between(11, 12),
        dataRule: isFeeFreeExactInFill,
      },
    ],
  ],
]);

function fits(length: Length, actual: number): boolean {
  if ('exactly' in length) return actual === length.exactly;
  return actual >= length.atLeast && actual <= (length.atMost ?? Number.MAX_SAFE_INTEGER);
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
    (shape.fixed ?? []).every(([index, address]) => accounts[index]?.address === address) &&
    (shape.dataRule?.(data) ?? true)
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
