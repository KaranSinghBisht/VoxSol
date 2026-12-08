import { createHash } from 'node:crypto';
import { getBase58Decoder } from '@solana/kit';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type {
  HistoryTransaction,
  SignatureInfo,
  SignaturePage,
  TransactionRead,
} from '@/features/chain/server/server-history';
import type { ActivityEntry } from '../../contract';
import type { ActivityChain } from '../chain-reads';
import type { LedgerItem, Verdict } from '../merge';

const base58 = getBase58Decoder();

/** A valid transaction signature made from a label: nobody's transaction. */
export function sigOf(label: string): string {
  const first = createHash('sha256').update(`a:${label}`).digest();
  const second = createHash('sha256').update(`b:${label}`).digest();
  return base58.decode(new Uint8Array([...first, ...second]));
}

export function info(label: string, slot: number, seconds: number, failed = false): SignatureInfo {
  return { signature: sigOf(label), slot: BigInt(slot), failed, blockTime: BigInt(seconds) };
}

/** A ledger entry as the merge takes it, at `seconds`. */
export function ledgerItem(label: string, seconds: number): LedgerItem {
  const at = new Date(seconds * 1000).toISOString();
  const entry: ActivityEntry = {
    source: 'ledger',
    signature: sigOf(label),
    kind: 'send',
    status: 'finalized',
    failure: null,
    at,
    legs: [{ direction: 'out', token: 'SOL', amount: '1000', valueThen: null }],
    currency: null,
    feeLamports: '5000',
    counterparty: null,
  };
  const id = createHash('sha256').update(label).digest('hex');
  const uuid = `${id.slice(0, 8)}-${id.slice(8, 12)}-4${id.slice(13, 16)}-8${id.slice(17, 20)}-${id.slice(20, 32)}`;
  return { entry, position: { createdAt: at, id: uuid }, atMs: seconds * 1000 };
}

export function receiveVerdict(
  amount: bigint,
  token: TokenSymbol = 'USDC',
  sender: string | null = null,
): Verdict {
  const legs = [{ direction: 'in' as const, token, amount }];
  return { kind: 'list', entryKind: 'receive', legs, counterparty: sender, fee: null };
}

/** A transaction with only the parts the classifier reads; balances default to unchanged. */
export function transaction(fields: Partial<HistoryTransaction> & { accounts: string[] }) {
  const zeros = fields.accounts.map(() => 0n);
  return {
    slot: 1n,
    failed: false,
    fee: 5_000n,
    signerCount: 1,
    preBalances: zeros,
    postBalances: zeros,
    preTokenBalances: [],
    postTokenBalances: [],
    ...fields,
  } satisfies HistoryTransaction;
}

export interface FakeChain extends ActivityChain {
  readonly calls: {
    readonly method: string;
    readonly target: string;
    readonly page?: SignaturePage;
  }[];
}

/**
 * A chain read from these lists (by account, newest first) and these
 * transactions, honouring `before` and `limit` as the RPC does, and
 * recording every call.
 */
export function fakeChain(
  lists: Readonly<Record<string, readonly SignatureInfo[]>>,
  transactions: ReadonlyMap<string, TransactionRead> = new Map(),
): FakeChain {
  const calls: FakeChain['calls'][number][] = [];
  return {
    calls,
    signatures: (account, page) => {
      calls.push({ method: 'signatures', target: account, page });
      const list = lists[account] ?? [];
      const from =
        page.before === null ? 0 : list.findIndex((item) => item.signature === page.before) + 1;
      return Promise.resolve(list.slice(from, from + page.limit));
    },
    transaction: (signature) => {
      calls.push({ method: 'transaction', target: signature });
      return Promise.resolve(transactions.get(signature) ?? { kind: 'absent' });
    },
  };
}
