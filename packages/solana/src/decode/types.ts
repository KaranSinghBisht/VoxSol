import type { Address } from '@solana/kit';

/** An account as one instruction sees it. */
export interface AccountRef {
  readonly address: Address;
  readonly signer: boolean;
  readonly writable: boolean;
}

/**
 * One of the transaction's accounts, in message order: the static accounts,
 * then the writable accounts loaded from lookup tables, then the read-only
 * ones. `fromLookupTable` says where the address came from.
 */
export interface MessageAccount extends AccountRef {
  readonly fromLookupTable: boolean;
}

/** A top-level instruction with its accounts resolved to addresses. */
export interface DecodedInstruction {
  readonly programAddress: Address;
  readonly accounts: readonly AccountRef[];
  readonly data: Uint8Array;
}

/** An account whose signature the transaction needs, in signature order. */
export interface RequiredSigner {
  readonly address: Address;
  readonly writable: boolean;
  /** Whether its signature slot already holds a signature (not 64 zero bytes). */
  readonly signed: boolean;
}

/**
 * A wire transaction, decoded and resolved: what the runtime would execute,
 * with every address spelled out. Built only by decodeTransaction.
 */
export interface DecodedTransaction {
  readonly version: 'legacy' | 0;
  /** The first required signer, who pays the network fee. */
  readonly feePayer: Address;
  readonly signers: readonly RequiredSigner[];
  readonly accounts: readonly MessageAccount[];
  readonly instructions: readonly DecodedInstruction[];
  /** The lookup tables the message names, in order. Empty for legacy. */
  readonly lookupTables: readonly Address[];
  /** The addresses loaded from those tables, as the runtime orders them. */
  readonly loadedAddresses: {
    readonly writable: readonly Address[];
    readonly readonly: readonly Address[];
  };
  /** The recent blockhash (or nonce value) the message carries. */
  readonly lifetimeToken: string;
  /** The exact message bytes the signatures cover. */
  readonly messageBytes: Uint8Array;
  /** The transaction as it was given, in base64. */
  readonly wire: string;
}
