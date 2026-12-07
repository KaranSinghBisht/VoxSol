// CreateV1: makes the Swig config account and its wallet address, with one
// role (id 0, the root). Layout from program/src/actions/create_v1.rs:
// discriminator u16, authority_type u16, authority_data_len u16, bump u8,
// wallet_address_bump u8, id [32], then the authority's public key and the
// root's actions. The payer signs and pays rent for both accounts; the root
// key itself does not have to sign.

import type { Address } from '@solana/kit';

import { encodeActions, type SwigAction } from '../actions';
import { addressBytes, concatBytes, u16, u8 } from '../bytes';
import {
  readonlyMeta,
  signerMeta,
  writableMeta,
  type SignerInput,
  type SwigInstructionWithSigners,
} from '../meta';
import {
  AuthorityType,
  ED25519_AUTHORITY_LENGTH,
  findSwigAccounts,
  SWIG_PROGRAM_ADDRESS,
  SwigInstruction,
  SYSTEM_PROGRAM_ADDRESS,
  type SwigAccounts,
} from '../program';

export interface CreateSwigInput {
  /** Signs and pays the rent: the user's main wallet. */
  readonly payer: SignerInput;
  /** 32 random bytes; the config account's seed. */
  readonly id: Uint8Array;
  /** The root authority's Ed25519 public key: the main wallet. */
  readonly root: Address;
  /** The root's permissions. VoxSol gives the main wallet `All`. */
  readonly rootActions?: readonly SwigAction[];
}

export interface CreatedSwig {
  readonly instruction: SwigInstructionWithSigners;
  readonly accounts: SwigAccounts;
}

const ROOT_ALL: readonly SwigAction[] = [{ kind: 'all' }];

export async function getCreateSwigInstruction(input: CreateSwigInput): Promise<CreatedSwig> {
  const accounts = await findSwigAccounts(input.id);
  const data = concatBytes([
    u16(SwigInstruction.CreateV1),
    u16(AuthorityType.Ed25519),
    u16(ED25519_AUTHORITY_LENGTH),
    u8(accounts.configBump),
    u8(accounts.walletBump),
    input.id,
    addressBytes(input.root),
    encodeActions(input.rootActions ?? ROOT_ALL),
  ]);
  const instruction: SwigInstructionWithSigners = {
    programAddress: SWIG_PROGRAM_ADDRESS,
    accounts: [
      writableMeta(accounts.config),
      signerMeta(input.payer, true),
      writableMeta(accounts.wallet),
      readonlyMeta(SYSTEM_PROGRAM_ADDRESS),
    ],
    data,
  };
  return { instruction, accounts };
}
