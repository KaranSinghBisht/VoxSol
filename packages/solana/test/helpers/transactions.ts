import {
  appendTransactionMessageInstructions,
  compileTransaction,
  compileTransactionMessage,
  createTransactionMessage,
  getAddressDecoder,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageEncoder,
  getShortU16Encoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type CompiledTransactionMessage,
  type CompiledTransactionMessageWithLifetime,
  type Instruction,
} from '@solana/kit';
import type { LookupTableLoader } from '../../src/decode/index';

/** A distinct, valid address made of one repeated byte: never anyone's wallet. */
export function addressOf(byte: number): Address {
  return getAddressDecoder().decode(new Uint8Array(32).fill(byte));
}

export const BLOCKHASH = {
  blockhash: addressOf(250) as string as Blockhash,
  lastValidBlockHeight: 1_000n,
};

/** A lookup-table loader that knows no tables. */
export const NO_TABLES: LookupTableLoader = () => Promise.resolve({});

/** A loader that answers from a fixed set of tables. */
export function tablesLoader(tables: Record<Address, readonly Address[]>): LookupTableLoader {
  return () => Promise.resolve(tables);
}

/** A v0 transaction message from `feePayer` with `instructions`, ready to compile. */
export function messageOf(feePayer: Address, instructions: readonly Instruction[]) {
  return pipe(
    createTransactionMessage({ version: 0 }),
    (message) => setTransactionMessageFeePayer(feePayer, message),
    (message) => setTransactionMessageLifetimeUsingBlockhash(BLOCKHASH, message),
    (message) => appendTransactionMessageInstructions(instructions, message),
  );
}

function legacyMessageOf(feePayer: Address, instructions: readonly Instruction[]) {
  return pipe(
    createTransactionMessage({ version: 'legacy' }),
    (message) => setTransactionMessageFeePayer(feePayer, message),
    (message) => setTransactionMessageLifetimeUsingBlockhash(BLOCKHASH, message),
    (message) => appendTransactionMessageInstructions(instructions, message),
  );
}

export type Compiled = CompiledTransactionMessage & CompiledTransactionMessageWithLifetime;

/** The compiled message of `instructions`, to tamper with before encoding. */
export function compiledOf(
  feePayer: Address,
  instructions: readonly Instruction[],
  version: 'legacy' | 0 = 0,
): Compiled {
  return version === 'legacy'
    ? compileTransactionMessage(legacyMessageOf(feePayer, instructions))
    : compileTransactionMessage(messageOf(feePayer, instructions));
}

/** The base64 wire form of an unsigned transaction. */
export function wireOf(
  feePayer: Address,
  instructions: readonly Instruction[],
  version: 'legacy' | 0 = 0,
): string {
  return version === 'legacy'
    ? getBase64EncodedWireTransaction(compileTransaction(legacyMessageOf(feePayer, instructions)))
    : getBase64EncodedWireTransaction(compileTransaction(messageOf(feePayer, instructions)));
}

export function base64(bytes: Uint8Array): string {
  return getBase64Decoder().decode(bytes);
}

/** Raw wire bytes: a signature count, the signatures, then the message bytes. */
export function wireBytes(signatures: readonly Uint8Array[], messageBytes: Uint8Array): Uint8Array {
  const count = getShortU16Encoder().encode(signatures.length);
  return Uint8Array.from([...count, ...signatures.flatMap((each) => [...each]), ...messageBytes]);
}

/** Encodes a (possibly tampered) compiled message with one empty signature per signer. */
export function wireOfCompiled(compiled: Compiled, signatureCount?: number): string {
  const messageBytes = Uint8Array.from(getCompiledTransactionMessageEncoder().encode(compiled));
  const count = signatureCount ?? compiled.header.numSignerAccounts;
  const signatures = Array.from({ length: count }, () => new Uint8Array(64));
  return base64(wireBytes(signatures, messageBytes));
}
