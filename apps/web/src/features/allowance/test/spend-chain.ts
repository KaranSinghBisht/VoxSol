import {
  getBase58Decoder,
  getBase64Encoder,
  getTransactionDecoder,
  type Address,
  type EncodedAccount,
} from '@solana/kit';
import type { SolUsdPrice } from '@/features/chain/sol-usd-oracle';
import { identifyInstruction } from '@voxsol/solana/check';
import { decodeTransaction, type DecodedTransaction } from '@voxsol/solana/decode';
import {
  LAMPORTS_PER_SIGNATURE,
  parseTokenAccount,
  type RawAccount,
  type SimulationAnswer,
} from '@voxsol/solana/observe';
import { FailedTransactionMetadata, type LiteSVM } from 'litesvm';
import type { SpendChain } from '../gate/spend-types';

function rawEncoded(account: EncodedAccount): RawAccount {
  return {
    lamports: account.lamports,
    programOwner: account.programAddress,
    executable: account.executable,
    data: Uint8Array.from(account.data),
  };
}

export function accountAt(svm: LiteSVM, at: Address): RawAccount | null {
  const account = svm.getAccount(at);
  if (!account.exists) return null;
  return rawEncoded(account);
}

function afterAccounts(
  addresses: readonly Address[],
  before: readonly (RawAccount | null)[],
  posts: readonly EncodedAccount[],
  writable: ReadonlySet<Address>,
): (RawAccount | null)[] {
  const posted = new Map(posts.map((post) => [post.address, rawEncoded(post)]));
  return addresses.map((at, index) => {
    const found = posted.get(at);
    if (found !== undefined) return found;
    if (writable.has(at)) return null;
    return before[index] ?? null;
  });
}

const MICRO = 1_000_000n;

function priorityFee(transaction: DecodedTransaction): bigint {
  let limit: number | null = null;
  let price = 0n;
  for (const ix of transaction.instructions) {
    const kind = identifyInstruction(ix.programAddress, ix.data, ix.accounts);
    const view = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength);
    if (kind === 'compute_budget.set_compute_unit_limit' && ix.data.length >= 5) {
      limit = view.getUint32(1, true);
    }
    if (kind === 'compute_budget.set_compute_unit_price' && ix.data.length >= 9) {
      price = view.getBigUint64(1, true);
    }
  }
  return (BigInt(limit ?? 0) * price + MICRO - 1n) / MICRO;
}

function extrasOf(svm: LiteSVM, transaction: DecodedTransaction) {
  const preBalances = transaction.accounts.map(
    (account) => accountAt(svm, account.address)?.lamports ?? 0n,
  );
  const preTokenBalances = transaction.accounts.flatMap((account, accountIndex) => {
    const raw = accountAt(svm, account.address);
    const parsed = raw === null ? null : parseTokenAccount(raw);
    return parsed === null ? [] : [{ accountIndex, amount: parsed.amount }];
  });
  const fee =
    LAMPORTS_PER_SIGNATURE * BigInt(transaction.signers.length) + priorityFee(transaction);
  return { fee, preBalances, preTokenBalances, loadedAddresses: transaction.loadedAddresses };
}

const FAILED: SimulationAnswer = {
  failed: true,
  accounts: null,
  fee: null,
  preBalances: null,
  preTokenBalances: null,
  loadedAddresses: null,
};

/** A throw or a bad wire is not a program failure. There is nothing to read. */
const UNREAD: SimulationAnswer = { ...FAILED, failed: false };

export interface SpendLite extends SpendChain {
  lastFailure(): string;
  simulates(): number;
  /** Replaces the next simulations. The real program is not asked. */
  setCraft(craft: ((addresses: readonly Address[]) => SimulationAnswer) | null): void;
  setOracle(price: SolUsdPrice | null): void;
}

/**
 * A spend chain on LiteSVM. Unsigned simulation turns signature checks off
 * for that call only, and restores them before anything is sent.
 */
export function spendChainOf(svm: LiteSVM): SpendLite {
  const state = {
    failure: '',
    count: 0,
    craft: null as ((addresses: readonly Address[]) => SimulationAnswer) | null,
    oracle: { price: 15_000_000_000n, conf: 15_000_000n } as SolUsdPrice | null,
  };

  return {
    lastFailure: () => state.failure,
    simulates: () => state.count,
    setCraft: (craft) => {
      state.craft = craft;
    },
    setOracle: (price) => {
      state.oracle = price;
    },
    getLatestBlockhash: () => {
      const slot = svm.getClock().slot;
      return Promise.resolve({
        ok: true,
        value: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: slot + 150n, slot },
      });
    },
    getAccounts: (addresses) =>
      Promise.resolve({
        slot: svm.getClock().slot,
        accounts: addresses.map((at) => accountAt(svm, at)),
      }),
    readOracle: (minContextSlot) => {
      const slot = svm.getClock().slot;
      if (slot < minContextSlot) return Promise.resolve(null);
      return Promise.resolve(state.oracle);
    },
    check: {
      loadLookupTables: (tables) => {
        const loaded: Record<Address, readonly Address[]> = {};
        for (const table of tables) loaded[table] = [];
        return Promise.resolve(loaded);
      },
    },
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
    simulate: async (wire, addresses, minContextSlot) => {
      state.count += 1;
      const slot = svm.getClock().slot;
      if (slot < minContextSlot) {
        state.failure = 'behind';
        return null;
      }
      if (state.craft !== null) return { slot, answer: state.craft(addresses) };
      const decoded = await decodeTransaction(wire, (tables) => {
        const loaded: Record<Address, readonly Address[]> = {};
        for (const table of tables) loaded[table] = [];
        return Promise.resolve(loaded);
      });
      if (!decoded.ok) {
        state.failure = 'decode';
        return { slot, answer: UNREAD };
      }
      const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
      const before = addresses.map((at) => accountAt(svm, at));
      const extras = extrasOf(svm, decoded.value);
      const writable = new Set<Address>();
      for (const account of decoded.value.accounts) {
        if (account.writable) writable.add(account.address);
      }
      svm.withSigverify(false);
      let result;
      try {
        result = svm.simulateTransaction(transaction);
      } catch (error) {
        state.failure = error instanceof Error ? error.message : 'simulate threw';
        return { slot, answer: UNREAD };
      } finally {
        svm.withSigverify(true);
      }
      if (result instanceof FailedTransactionMetadata) {
        state.failure = `${result.toString()}\n${result.meta().logs().join('\n')}`;
        return { slot, answer: FAILED };
      }
      return {
        slot,
        answer: {
          failed: false,
          accounts: afterAccounts(addresses, before, result.postAccounts(), writable),
          ...extras,
        },
      };
    },
  };
}
