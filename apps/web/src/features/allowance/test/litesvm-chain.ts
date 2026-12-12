import {
  getBase58Decoder,
  getBase64Encoder,
  getTransactionDecoder,
  type Address,
  type EncodedAccount,
  type Signature,
} from '@solana/kit';
import { decodeTransaction, type DecodedTransaction } from '@voxsol/solana/decode';
import type { ObservationRpc, RawAccount } from '@voxsol/solana/observe';
import { FailedTransactionMetadata, TransactionMetadata, type LiteSVM } from 'litesvm';
import {
  assembleExact,
  exactAddresses,
  type SimulateExactRequest,
} from '@/features/chain/simulate-exact';
import type { AllowanceChain } from '../gate/types';

/**
 * LiteSVM's post-account list is the accounts the transaction wrote. A writable
 * the runtime dropped was closed. An address we asked about that the transaction
 * never wrote (a session token account that already existed and was not touched)
 * keeps the balance we read before.
 */
function afterAccounts(
  addresses: readonly Address[],
  before: readonly (RawAccount | null)[],
  posts: readonly EncodedAccount[],
  writable: ReadonlySet<Address>,
): (RawAccount | null)[] {
  const posted = new Map(posts.map((post) => [post.address, rawEncoded(post)]));
  return addresses.map((address, index) => {
    const found = posted.get(address);
    if (found !== undefined) return found;
    if (writable.has(address)) return null;
    return before[index] ?? null;
  });
}

function rawEncoded(account: EncodedAccount): RawAccount {
  return {
    lamports: account.lamports,
    programOwner: account.programAddress,
    executable: account.executable,
    data: Uint8Array.from(account.data),
  };
}

function rawAt(svm: LiteSVM, address: Address): RawAccount | null {
  const account = svm.getAccount(address);
  if (!account.exists) return null;
  return rawEncoded(account);
}

function writableOf(transaction: DecodedTransaction): Set<Address> {
  const writable = new Set<Address>();
  for (const account of transaction.accounts) {
    if (account.writable) writable.add(account.address);
  }
  return writable;
}

export interface LiteChain extends AllowanceChain {
  /** The last simulation or send failure, for a test assertion. Never returned to the gate. */
  lastFailure(): string;
}

/**
 * An `AllowanceChain` backed by LiteSVM. Unsigned simulation turns signature
 * checks off for that call only: `withSigverify` mutates this instance and
 * returns it (litesvm 1.6.3), so the flag is restored before anything is sent.
 */
export function createLiteChain(svm: LiteSVM): LiteChain {
  svm.withTransactionHistory(100n);
  const state = { failure: '' };

  const simulateExact = (request: SimulateExactRequest) => {
    const addresses = exactAddresses(request);
    const before = addresses.map((address) => rawAt(svm, address));
    const transaction = getTransactionDecoder().decode(
      getBase64Encoder().encode(request.transaction.wire),
    );
    svm.withSigverify(false);
    let result;
    try {
      result = svm.simulateTransaction(transaction);
    } catch (error) {
      state.failure = error instanceof Error ? error.message : 'simulate threw';
      return Promise.resolve({ ok: false as const, reason: 'simulation_unavailable' as const });
    } finally {
      svm.withSigverify(true);
    }
    if (result instanceof FailedTransactionMetadata) {
      state.failure = `${result.toString()}\n${result.meta().logs().join('\n')}`;
      return Promise.resolve({ ok: false as const, reason: 'simulation_failed' as const });
    }
    const simulation = {
      failed: false,
      accounts: afterAccounts(
        addresses,
        before,
        result.postAccounts(),
        writableOf(request.transaction),
      ),
      fee: null,
      preBalances: null,
      preTokenBalances: null,
      loadedAddresses: null,
    };
    const exact = assembleExact({ request, addresses, before, simulation });
    if (!exact.ok) state.failure = exact.reason;
    return Promise.resolve(exact);
  };

  return {
    lastFailure: () => state.failure,
    getLatestBlockhash: () => {
      const slot = svm.getClock().slot;
      return Promise.resolve({
        ok: true,
        value: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: slot + 150n, slot },
      });
    },
    simulateExact,
    getMinimumBalanceForRentExemption: (dataLength) =>
      Promise.resolve({ ok: true, value: svm.minimumBalanceForRentExemption(BigInt(dataLength)) }),
    sendTransaction: (encoded) => {
      const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(encoded));
      const result = svm.sendTransaction(transaction);
      if (result instanceof FailedTransactionMetadata) {
        state.failure = `${result.toString()}\n${result.meta().logs().join('\n')}`;
        return Promise.resolve({ ok: false as const, failure: 'refused' as const });
      }
      return Promise.resolve({
        ok: true as const,
        value: getBase58Decoder().decode(result.signature()),
      });
    },
    check: {
      loadLookupTables: (tables) => {
        const loaded: Record<Address, readonly Address[]> = {};
        for (const table of tables) loaded[table] = [];
        return Promise.resolve(loaded);
      },
    },
    getSignatureStatus: (signature) => {
      const found = svm.getTransaction(signature as Signature);
      const slot = svm.getClock().slot;
      const value =
        found === null
          ? { state: 'not_found' as const }
          : found instanceof FailedTransactionMetadata
            ? { state: 'finalized' as const, failed: true }
            : found instanceof TransactionMetadata
              ? { state: 'finalized' as const, failed: false }
              : { state: 'not_found' as const };
      return Promise.resolve({
        ok: true as const,
        value: { value, contextSlot: slot, source: 'litesvm' },
      });
    },
    getFinalizedPoint: () => {
      const slot = svm.getClock().slot;
      return Promise.resolve({
        ok: true as const,
        value: { value: { height: slot }, contextSlot: slot, source: 'litesvm' },
      });
    },
    historyWindow: (source) => (source === 'litesvm' ? 10_000n : null),
  };
}

const EMPTY_SIMULATION = {
  failed: true,
  accounts: null,
  fee: null,
  preBalances: null,
  preTokenBalances: null,
  loadedAddresses: null,
};

/**
 * The two RPC calls a setup step makes. Unsigned simulation turns signature
 * checks off for that call only, the same way `createLiteChain` does.
 */
export function createLiteObserve(svm: LiteSVM): ObservationRpc {
  return {
    getAccounts: (addresses) =>
      Promise.resolve({
        slot: svm.getClock().slot,
        accounts: addresses.map((address) => rawAt(svm, address)),
      }),
    simulate: async (wire, addresses) => {
      const decoded = await decodeTransaction(wire, (tables) => {
        const loaded: Record<Address, readonly Address[]> = {};
        for (const table of tables) loaded[table] = [];
        return Promise.resolve(loaded);
      });
      if (!decoded.ok) return EMPTY_SIMULATION;
      const before = addresses.map((address) => rawAt(svm, address));
      const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
      svm.withSigverify(false);
      try {
        const result = svm.simulateTransaction(transaction);
        if (result instanceof FailedTransactionMetadata) return EMPTY_SIMULATION;
        return {
          failed: false,
          accounts: afterAccounts(
            addresses,
            before,
            result.postAccounts(),
            writableOf(decoded.value),
          ),
          fee: null,
          preBalances: null,
          preTokenBalances: null,
          loadedAddresses: null,
        };
      } catch {
        return EMPTY_SIMULATION;
      } finally {
        svm.withSigverify(true);
      }
    },
  };
}
