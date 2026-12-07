// Node types for this file only: LiteSVM runs the real programs natively, in tests.
/// <reference types="node" />
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  lamports,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type EncodedAccount,
  type Instruction,
  type MaybeEncodedAccount,
} from '@solana/kit';
import { FailedTransactionMetadata, LiteSVM } from 'litesvm';
import type { ObservationRpc, RawAccount } from '../../src/observe/index';
import { TOKEN_PROGRAM } from '../../src/programs';
import { SOL_MINT, mintData, tokenData, type TokenFields } from './accounts';

function raw(account: MaybeEncodedAccount | EncodedAccount | undefined): RawAccount | null {
  if (account === undefined || ('exists' in account && !account.exists)) return null;
  if (account.lamports === 0n) return null;
  return {
    lamports: account.lamports,
    programOwner: account.programAddress,
    executable: account.executable,
    data: Uint8Array.from(account.data),
  };
}

/** An unsigned v0 transaction with LiteSVM's latest blockhash. */
export function wireOn(
  svm: LiteSVM,
  feePayer: Address,
  instructions: readonly Instruction[],
): string {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (each) => setTransactionMessageFeePayer(feePayer, each),
    (each) => setTransactionMessageLifetimeUsingBlockhash(blockhashOf(svm), each),
    (each) => appendTransactionMessageInstructions(instructions, each),
  );
  return getBase64EncodedWireTransaction(compileTransaction(message));
}

/** A LiteSVM with signature checks off, since the checker runs before the user signs. */
export function newChain(): LiteSVM {
  return new LiteSVM().withSigverify(false);
}

export function blockhashOf(svm: LiteSVM): { blockhash: Blockhash; lastValidBlockHeight: bigint } {
  return { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 1_000_000n };
}

export function fund(svm: LiteSVM, address: Address, amount: bigint): void {
  svm.airdrop(address, lamports(amount));
}

/** Puts a registry mint at its real address. */
export function addMint(svm: LiteSVM, mint: Address, decimals: number, authority: Address): void {
  const data = mintData(decimals, authority);
  svm.setAccount({
    address: mint,
    data,
    executable: false,
    lamports: lamports(svm.minimumBalanceForRentExemption(BigInt(data.length))),
    programAddress: TOKEN_PROGRAM,
    space: BigInt(data.length),
  });
}

/** Puts a token account at `address`. */
export function addTokenAccount(svm: LiteSVM, address: Address, fields: TokenFields): void {
  const data = tokenData(fields);
  const rent = svm.minimumBalanceForRentExemption(BigInt(data.length));
  const wrapped = fields.mint === SOL_MINT ? fields.amount : 0n;
  svm.setAccount({
    address,
    data,
    executable: false,
    lamports: lamports(rent + wrapped),
    programAddress: TOKEN_PROGRAM,
    space: BigInt(data.length),
  });
}

/**
 * The checker's RPC, answered by LiteSVM: the accounts as they are, and the
 * post-state of a real execution of the exact bytes. LiteSVM has no fee,
 * pre-balance or lookup-table extras, so those stay null.
 */
export function chainRpc(svm: LiteSVM): ObservationRpc {
  return {
    getAccounts: (addresses) =>
      Promise.resolve({
        slot: svm.getClock().slot,
        accounts: addresses.map((address) => raw(svm.getAccount(address))),
      }),
    simulate: (wire, addresses) => {
      const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
      const result = svm.simulateTransaction(transaction);
      const none = { fee: null, preBalances: null, preTokenBalances: null, loadedAddresses: null };
      if (result instanceof FailedTransactionMetadata) {
        return Promise.resolve({ failed: true, accounts: null, ...none });
      }
      const post = new Map(result.postAccounts().map((account) => [account.address, account]));
      const accounts = addresses.map((address) =>
        post.has(address) ? raw(post.get(address)) : raw(svm.getAccount(address)),
      );
      return Promise.resolve({ failed: false, accounts, ...none });
    },
  };
}
