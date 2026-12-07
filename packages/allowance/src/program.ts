// Swig's program address and the two accounts every allowance has: the config
// account (roles and limits, owned by Swig) and the wallet address (a system
// account that holds the SOL and owns the token accounts). Seeds are from
// state/src/swig.rs: ["swig", id] and ["swig-wallet-address", config].

import { address, getProgramDerivedAddress, type Address } from '@solana/kit';
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';

import { addressBytes } from './bytes';

export const SWIG_PROGRAM_ADDRESS = address('swigypWHEksbC64pWKwah1WTeh9JXwx8H1rJHLdbQMB');
export const SYSTEM_PROGRAM_ADDRESS = address('11111111111111111111111111111111');

// Instruction discriminators (u16) from program/src/instruction.rs.
export const SwigInstruction = {
  CreateV1: 0,
  AddAuthorityV1: 1,
  RemoveAuthorityV1: 2,
  UpdateAuthorityV1: 3,
  SignV2: 11,
  TransferAssetsV1: 13,
  CloseTokenAccountV1: 14,
  CloseSwigV1: 15,
  ReplaceAuthorityV1: 16,
  SetRentClaimerV1: 17,
  AddAuthorizationLockV1: 25,
} as const;

// Authority types (u16) from state/src/authority/mod.rs. Only Ed25519 is used:
// the main wallet (root) and the device key are both Ed25519 keys.
export const AuthorityType = { Ed25519: 1 } as const;
export const ED25519_AUTHORITY_LENGTH = 32;

export interface SwigAccounts {
  readonly config: Address;
  readonly configBump: number;
  readonly wallet: Address;
  readonly walletBump: number;
}

const encoder = new TextEncoder();

/** The wallet address a config account signs for: ["swig-wallet-address", config]. */
export async function findSwigWalletAddress(config: Address): Promise<Address> {
  const [wallet] = await getProgramDerivedAddress({
    programAddress: SWIG_PROGRAM_ADDRESS,
    seeds: [encoder.encode('swig-wallet-address'), addressBytes(config)],
  });
  return wallet;
}

/** A wallet's associated token account for a mint, under the classic token program. */
export async function findAssociatedTokenAccount(owner: Address, mint: Address): Promise<Address> {
  const [account] = await findAssociatedTokenPda({
    owner,
    mint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return account;
}

/** The allowance's own token account for a mint: the wallet address's associated account. */
export function findAllowanceTokenAccount(wallet: Address, mint: Address): Promise<Address> {
  return findAssociatedTokenAccount(wallet, mint);
}

export async function findSwigAccounts(id: Uint8Array): Promise<SwigAccounts> {
  if (id.length !== 32) {
    throw new RangeError('A Swig id is 32 bytes');
  }
  const [config, configBump] = await getProgramDerivedAddress({
    programAddress: SWIG_PROGRAM_ADDRESS,
    seeds: [encoder.encode('swig'), id],
  });
  const [wallet, walletBump] = await getProgramDerivedAddress({
    programAddress: SWIG_PROGRAM_ADDRESS,
    seeds: [encoder.encode('swig-wallet-address'), addressBytes(config)],
  });
  return { config, configBump, wallet, walletBump };
}
