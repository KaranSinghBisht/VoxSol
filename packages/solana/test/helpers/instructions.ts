import {
  getAllocateInstruction,
  getAllocateWithSeedInstruction,
  getAssignInstruction,
  getAssignWithSeedInstruction,
  getAdvanceNonceAccountInstruction,
  getCreateAccountInstruction,
  getTransferSolInstruction,
} from '@solana-program/system';
import {
  AuthorityType,
  getApproveCheckedInstruction,
  getApproveInstruction,
  getBatchInstruction,
  getBurnInstruction,
  getCloseAccountInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  getCreateAssociatedTokenInstruction,
  getRevokeInstruction,
  getSetAuthorityInstruction,
  getSyncNativeInstruction,
  getTransferCheckedInstruction,
  getTransferInstruction,
  getWithdrawExcessLamportsInstruction,
} from '@solana-program/token';
import { AccountRole, createNoopSigner, type Address, type Instruction } from '@solana/kit';
import {
  COMPUTE_BUDGET_PROGRAM,
  JUPITER_AGGREGATOR_V6,
  JUPITER_ORDER_ENGINE,
  TOKEN_2022_PROGRAM,
} from '../../src/programs';
import { addressOf } from './transactions';

/**
 * Instructions built with the official program clients, so the tests check
 * the allowlist against the real encodings rather than against itself.
 */
export const WALLET = addressOf(1);
export const FRIEND = addressOf(2);
export const ATTACKER = addressOf(66);
export const MINT = addressOf(30);
export const WALLET_TOKENS = addressOf(31);
export const FRIEND_TOKENS = addressOf(32);

const wallet = createNoopSigner(WALLET);

/** Little-endian bytes of an unsigned integer. */
function le(value: bigint, bytes: number): number[] {
  return Array.from({ length: bytes }, (_, index) => Number((value >> BigInt(8 * index)) & 0xffn));
}

/** Compute budget instructions by hand: Kit 8.6 builds them only inside a message. */
export const limit = (units = 50_000): Instruction => ({
  programAddress: COMPUTE_BUDGET_PROGRAM,
  data: Uint8Array.from([2, ...le(BigInt(units), 4)]),
});
export const price = (microLamports = 1_000n): Instruction => ({
  programAddress: COMPUTE_BUDGET_PROGRAM,
  data: Uint8Array.from([3, ...le(microLamports, 8)]),
});

export const transferSol = (to: Address = FRIEND, amount = 1_000n) =>
  getTransferSolInstruction({ source: wallet, destination: to, amount });

export const transferChecked = (destination: Address = FRIEND_TOKENS, amount = 1_500_000n) =>
  getTransferCheckedInstruction({
    source: WALLET_TOKENS,
    mint: MINT,
    destination,
    authority: wallet,
    amount,
    decimals: 6,
  });

export const transferChecked2022 = () =>
  getTransferCheckedInstruction(
    {
      source: WALLET_TOKENS,
      mint: MINT,
      destination: FRIEND_TOKENS,
      authority: wallet,
      amount: 1n,
      decimals: 6,
    },
    { programAddress: TOKEN_2022_PROGRAM },
  );

export const createIdempotent = (owner: Address = FRIEND, ata: Address = FRIEND_TOKENS) =>
  getCreateAssociatedTokenIdempotentInstruction({ payer: wallet, ata, owner, mint: MINT });

export const syncNative = () => getSyncNativeInstruction({ account: WALLET_TOKENS });

export const closeAccount = () =>
  getCloseAccountInstruction({ account: WALLET_TOKENS, destination: WALLET, owner: wallet });

/** Instructions the brief names, each of which must be refused for a send and a swap. */
export const HOSTILE: readonly [string, Instruction][] = [
  [
    'Token Approve',
    getApproveInstruction({ source: WALLET_TOKENS, delegate: ATTACKER, owner: wallet, amount: 1n }),
  ],
  [
    'Token ApproveChecked',
    getApproveCheckedInstruction({
      source: WALLET_TOKENS,
      mint: MINT,
      delegate: ATTACKER,
      owner: wallet,
      amount: 1n,
      decimals: 6,
    }),
  ],
  [
    'Token SetAuthority',
    getSetAuthorityInstruction({
      owned: WALLET_TOKENS,
      owner: wallet,
      authorityType: AuthorityType.AccountOwner,
      newAuthority: ATTACKER,
    }),
  ],
  ['Token Revoke', getRevokeInstruction({ source: WALLET_TOKENS, owner: wallet })],
  [
    'Token Transfer (unchecked)',
    getTransferInstruction({
      source: WALLET_TOKENS,
      destination: FRIEND_TOKENS,
      authority: wallet,
      amount: 1n,
    }),
  ],
  [
    'Token Burn',
    getBurnInstruction({ account: WALLET_TOKENS, mint: MINT, authority: wallet, amount: 1n }),
  ],
  ['Token Batch', getBatchInstruction([])],
  [
    'Token WithdrawExcessLamports',
    getWithdrawExcessLamportsInstruction({
      source: WALLET_TOKENS,
      destination: ATTACKER,
      authority: wallet,
    }),
  ],
  [
    'Associated Token Create (not idempotent)',
    getCreateAssociatedTokenInstruction({
      payer: wallet,
      ata: FRIEND_TOKENS,
      owner: FRIEND,
      mint: MINT,
    }),
  ],
  ['System Assign', getAssignInstruction({ account: wallet, programAddress: ATTACKER })],
  [
    'System AssignWithSeed',
    getAssignWithSeedInstruction({
      account: FRIEND,
      baseAccount: wallet,
      base: WALLET,
      seed: 'x',
      programAddress: ATTACKER,
    }),
  ],
  ['System Allocate', getAllocateInstruction({ newAccount: wallet, space: 100n })],
  [
    'System AllocateWithSeed',
    getAllocateWithSeedInstruction({
      newAccount: FRIEND,
      baseAccount: wallet,
      base: WALLET,
      seed: 'x',
      space: 100n,
      programAddress: ATTACKER,
    }),
  ],
  [
    'System CreateAccount',
    getCreateAccountInstruction({
      payer: wallet,
      newAccount: createNoopSigner(FRIEND),
      lamports: 1n,
      space: 0n,
      programAddress: ATTACKER,
    }),
  ],
  [
    'System AdvanceNonceAccount',
    getAdvanceNonceAccountInstruction({ nonceAccount: FRIEND, nonceAuthority: wallet }),
  ],
];

/** A raw instruction for programs with no client here. */
export function raw(
  programAddress: Address,
  data: readonly number[],
  accountCount = 0,
): Instruction {
  return {
    programAddress,
    accounts: Array.from({ length: accountCount }, (_, index) => ({
      address: addressOf(100 + index),
      role: AccountRole.WRITABLE,
    })),
    data: Uint8Array.from(data),
  };
}

export function hex(bytes: string): number[] {
  return Array.from({ length: bytes.length / 2 }, (_, index) =>
    Number.parseInt(bytes.slice(index * 2, index * 2 + 2), 16),
  );
}

/** A Jupiter route_v2 with 10 named accounts and two route accounts. */
export const jupiterRouteV2 = () =>
  raw(JUPITER_AGGREGATOR_V6, [...hex('bb64facc31c4af14'), ...new Array<number>(30).fill(0)], 12);

/**
 * A JupiterZ fill as Jupiter's RFQ docs lay it out: discriminator, three
 * 8-byte arguments, then the 5-byte trailer (fee_bps u16, flags u8,
 * integrator_fee_bps u16). By default Jupiter takes 10 bps, exact-in, and no
 * integrator fee.
 */
export const orderEngineFill = (accountCount = 11, trailer: readonly number[] = [10, 0, 0, 0, 0]) =>
  raw(
    JUPITER_ORDER_ENGINE,
    [...hex('a860b7a35c0a28a0'), ...new Array<number>(24).fill(0), ...trailer],
    accountCount,
  );
