import {
  getBase58Decoder,
  getBase64Decoder,
  getCompiledTransactionMessageDecoder,
  getSignatureFromTransaction,
  getTransactionEncoder,
  type Address,
  type Transaction,
} from '@solana/kit';
import { LAMPORTS_PER_SIGNATURE, parseTokenAccount } from '@voxsol/solana/observe';
import type { LiteSVM } from 'litesvm';
import { loadedBy } from './lite-tables';
import { accountAt } from './spend-chain';

const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';
const SET_LIMIT = 2;
const SET_PRICE = 3;
const MICRO = 1_000_000n;
const base58 = getBase58Decoder();

/** What the accounts of one transaction held at one moment. */
interface Held {
  readonly lamports: readonly bigint[];
  readonly tokens: readonly {
    readonly accountIndex: number;
    readonly mint: Address;
    readonly owner: Address;
    readonly uiTokenAmount: { readonly amount: string };
  }[];
}

/** A transaction that ran, as a node keeps it. */
interface Landed {
  readonly signature: string;
  readonly transaction: Transaction;
  readonly message: Message;
  /** What it takes from lookup tables, which come after its own accounts. */
  readonly loaded: ReturnType<typeof loadedBy>;
  readonly accounts: readonly Address[];
  readonly fee: bigint;
  readonly slot: bigint;
  readonly blockTime: bigint;
  readonly failed: boolean;
  readonly before: Held;
  readonly after: Held;
}

type Message = ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>['decode']>;

function heldBy(svm: LiteSVM, accounts: readonly Address[]): Held {
  const raw = accounts.map((at) => accountAt(svm, at));
  return {
    lamports: raw.map((account) => account?.lamports ?? 0n),
    tokens: raw.flatMap((account, accountIndex) => {
      const token = account === null ? null : parseTokenAccount(account);
      if (token === null) return [];
      const { mint, owner, amount } = token;
      return [{ accountIndex, mint, owner, uiTokenAmount: { amount: amount.toString() } }];
    }),
  };
}

/** 5,000 lamports a signature, and what the compute budget offers on top. */
function feeOf(message: Message): bigint {
  let limit = 0n;
  let price = 0n;
  for (const { programAddressIndex, data } of 'instructions' in message
    ? message.instructions
    : []) {
    if (message.staticAccounts[programAddressIndex] !== COMPUTE_BUDGET || data === undefined) {
      continue;
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (data[0] === SET_LIMIT) limit = BigInt(view.getUint32(1, true));
    if (data[0] === SET_PRICE) price = view.getBigUint64(1, true);
  }
  const signatures = BigInt(message.header.numSignerAccounts);
  return LAMPORTS_PER_SIGNATURE * signatures + (limit * price + MICRO - 1n) / MICRO;
}

/** The message as a node writes it out at encoding `json`. */
function messageJson(message: Message) {
  const { header, staticAccounts: accountKeys } = message;
  const instructions = 'instructions' in message ? message.instructions : [];
  return {
    accountKeys,
    header: {
      numRequiredSignatures: header.numSignerAccounts,
      numReadonlySignedAccounts: header.numReadonlySignerAccounts,
      numReadonlyUnsignedAccounts: header.numReadonlyNonSignerAccounts,
    },
    recentBlockhash: message.lifetimeToken,
    instructions: instructions.map(({ programAddressIndex, accountIndices, data }) => ({
      programIdIndex: programAddressIndex,
      accounts: accountIndices ?? [],
      data: base58.decode(data ?? new Uint8Array()),
      stackHeight: 1,
    })),
    addressTableLookups: (message.version === 0 ? (message.addressTableLookups ?? []) : []).map(
      ({ lookupTableAddress, writableIndexes, readonlyIndexes }) => ({
        accountKey: lookupTableAddress,
        writableIndexes,
        readonlyIndexes,
      }),
    ),
  };
}

/** getTransaction's answer, in the encoding asked for. */
function transactionJson(landed: Landed, encoding: unknown) {
  const { transaction, message, accounts, before, after } = landed;
  const wire = getBase64Decoder().decode(getTransactionEncoder().encode(transaction));
  const signatures = accounts
    .slice(0, message.header.numSignerAccounts)
    .map((signer) => base58.decode(transaction.signatures[signer] ?? new Uint8Array(64)));
  return {
    slot: landed.slot,
    blockTime: landed.blockTime,
    version: 0,
    meta: {
      err: landed.failed ? { InstructionError: [0, 'Custom'] } : null,
      fee: landed.fee,
      preBalances: before.lamports,
      postBalances: after.lamports,
      preTokenBalances: before.tokens,
      postTokenBalances: after.tokens,
      loadedAddresses: landed.loaded,
    },
    transaction:
      encoding === 'base64' ? [wire, 'base64'] : { signatures, message: messageJson(message) },
  };
}

type Config = Readonly<Record<string, unknown>>;

/**
 * For tests: what a node remembers of the transactions that ran, with every
 * account's balances around each, so the app can read them back as history.
 */
export function liteHistory(svm: LiteSVM) {
  const landed: Landed[] = [];
  return {
    /** Runs one, and keeps what it changed. `work` says whether it succeeded. */
    around: (transaction: Transaction, work: () => boolean): void => {
      const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
      const loaded = loadedBy(svm, message);
      const accounts = [...message.staticAccounts, ...loaded.writable, ...loaded.readonly];
      const { slot, unixTimestamp } = svm.getClock();
      const before = heldBy(svm, accounts);
      const failed = !work();
      landed.unshift({
        signature: getSignatureFromTransaction(transaction),
        transaction,
        message,
        loaded,
        accounts,
        fee: feeOf(message),
        slot,
        blockTime: unixTimestamp,
        failed,
        before,
        after: heldBy(svm, accounts),
      });
    },
    forget: () => {
      landed.length = 0;
    },
    getTransaction: (signature: string, config: Config) => {
      const found = landed.find((each) => each.signature === signature);
      return found === undefined ? null : transactionJson(found, config.encoding);
    },
    getSignaturesForAddress: (account: string, config: Config) => {
      const naming = landed.filter((each) => each.accounts.some((at) => at === account));
      const from = naming.findIndex((each) => each.signature === config.before) + 1;
      return naming.slice(from, from + Number(config.limit)).map((each) => ({
        signature: each.signature,
        slot: each.slot,
        blockTime: each.blockTime,
        err: each.failed ? { InstructionError: [0, 'Custom'] } : null,
      }));
    },
  };
}
