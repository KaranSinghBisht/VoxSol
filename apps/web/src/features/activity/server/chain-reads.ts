import 'server-only';
import { TOKENS } from '@voxsol/intents/tokens';
import type { DiscoveryRead } from '@voxsol/allowance';
import type { OwnAllowance } from '@/features/allowance/server/own-allowances';
import {
  SIGNATURES_PER_CALL_MAX,
  type SignatureInfo,
  type SignaturePage,
  type TransactionRead,
} from '@/features/chain/server/server-history';
import { createTtlCache, type TtlCache } from '@/features/portfolio/server/ttl-cache';
import { CHAIN_SOURCES, type ChainPositions, type ChainSource } from './cursor';
import type { ChainBuffers, SourceBuffer, Verdict } from './merge';
import type { OwnAccounts } from './own-accounts';
import { classifyForUser } from './own-moves';
import type { Mints } from './receives';

/**
 * The chain's part of a page, bounded: on the first page one
 * getMultipleAccounts to find the user's AI allowances, then one
 * getSignaturesForAddress per list (the wallet, its USDC and USDT token
 * accounts, and up to three allowances), then at most
 * TRANSACTION_READS_PER_PAGE getTransaction calls, READ_CONCURRENCY at a
 * time, newest first. Helius's free plan allows 10 RPC requests a second
 * for the whole app and 1M credits a month (checked 8 Dec 2026,
 * https://www.helius.dev/docs/billing/rate-limits): a first page costs at
 * most 1 + 3 + 10 credits, one more for each allowance (and one more per
 * list whose first block fills a read, read again whole), and the caches
 * below make a reload cost far less. Every call also waits its turn at the
 * instance's limiter (rpc-limiter.ts).
 */
export const SIGNATURES_PER_SOURCE = 25;
export const TRANSACTION_READS_PER_PAGE = 10;
export const READ_CONCURRENCY = 2;

/** The three reads, over the server's RPC (live-deps.ts) or a stand-in in tests. */
export interface ActivityChain {
  /** The accounts at these addresses, to find the user's allowances. */
  readonly accounts: DiscoveryRead;
  signatures(account: string, page: SignaturePage): Promise<SignatureInfo[]>;
  transaction(signature: string): Promise<TransactionRead>;
}

/** A transaction the node says it doesn't have is asked for again this many times, then counted unreadable. */
export const ABSENT_TRIES = 3;

/**
 * Per server instance: a wallet's allowances and the signature lists for a
 * few seconds, verdicts for longer (finalized data), and how often each
 * transaction came back absent.
 */
export interface ChainCaches {
  readonly allowances: TtlCache<readonly OwnAllowance[]>;
  readonly lists: TtlCache<SignatureInfo[]>;
  readonly verdicts: TtlCache<Verdict>;
  readonly absences: Map<string, number>;
}

export function createChainCaches(now?: () => number): ChainCaches {
  const clock = now === undefined ? {} : { now };
  const brief = { freshForMs: 15_000, maxEntries: 500, ...clock };
  return {
    allowances: createTtlCache<readonly OwnAllowance[]>(brief),
    lists: createTtlCache<SignatureInfo[]>(brief),
    verdicts: createTtlCache<Verdict>({ freshForMs: 10 * 60_000, maxEntries: 5_000, ...clock }),
    absences: new Map(),
  };
}

const MINTS: Mints = {
  SOL: TOKENS.SOL.mint,
  USDC: TOKENS.USDC.mint,
  USDT: TOKENS.USDT.mint,
};

/** Whether one block fills a whole read: the merge could take nothing from it. */
function oneBlock(items: readonly SignatureInfo[], limit: number): boolean {
  return items.length === limit && items[0]?.slot === items[limit - 1]?.slot;
}

async function readList(
  chain: ActivityChain,
  caches: ChainCaches,
  account: string,
  before: string | null,
  limit: number,
): Promise<SourceBuffer<SignatureInfo>> {
  const key = `${account}|${before ?? 'newest'}|${String(limit)}`;
  const items = await caches.lists(key, () => chain.signatures(account, { before, limit }));
  return { items, exhausted: items.length < limit };
}

/**
 * Each list from its position: nothing is asked of a finished one, or of an
 * allowance the user doesn't have. A list whose first block fills the read
 * is read again with the largest limit (one more credit), so one busy block
 * doesn't end the listing.
 */
export async function readBuffers(
  chain: ActivityChain,
  caches: ChainCaches,
  accounts: OwnAccounts['lists'],
  positions: ChainPositions,
): Promise<ChainBuffers> {
  const read = async (source: ChainSource): Promise<SourceBuffer<SignatureInfo>> => {
    const position = positions[source];
    const account = accounts[source];
    if (position === 'end' || account === null) return { items: [], exhausted: true };
    const before = position === 'start' ? null : position.after;
    const first = await readList(chain, caches, account, before, SIGNATURES_PER_SOURCE);
    if (!oneBlock(first.items, SIGNATURES_PER_SOURCE)) return first;
    return readList(chain, caches, account, before, SIGNATURES_PER_CALL_MAX);
  };
  const [wallet, USDC, USDT, allowance1, allowance2, allowance3] = await Promise.all([
    read('wallet'),
    read('USDC'),
    read('USDT'),
    read('allowance1'),
    read('allowance2'),
    read('allowance3'),
  ]);
  return { wallet, USDC, USDT, allowance1, allowance2, allowance3 };
}

/** Every signature in the buffers once, newest slot first: roughly the order the merge meets them. */
export function signaturesByAge(buffers: ChainBuffers): SignatureInfo[] {
  const unique = new Map<string, SignatureInfo>();
  for (const source of CHAIN_SOURCES) {
    for (const info of buffers[source].items) {
      if (!unique.has(info.signature)) unique.set(info.signature, info);
    }
  }
  return [...unique.values()].sort((a, b) => (a.slot === b.slot ? 0 : a.slot > b.slot ? -1 : 1));
}

/** A transaction the node didn't have: never kept, so the next page asks again. */
class Absent extends Error {
  override readonly name = 'Absent';
}

function verdictOf(read: TransactionRead, { own, swaps }: VerdictRequest): Verdict {
  if (read.kind === 'absent') throw new Absent();
  if (read.kind === 'unreadable') return { kind: 'skip', reason: 'unreadable' };
  const move = classifyForUser(read.transaction, own, MINTS);
  if (move.kind === 'failed' || move.kind === 'other_token' || move.kind === 'nothing') {
    return { kind: 'skip', reason: move.kind };
  }
  const { kind: entryKind, legs, counterparty, fee } = move;
  if (entryKind === 'outside' && read.transaction.signatures.some((each) => swaps.has(each))) {
    // What was given, then what came back, as the ledger will have it.
    const inOrder = [
      ...legs.filter((leg) => leg.direction === 'out'),
      ...legs.filter((leg) => leg.direction === 'in'),
    ];
    return { kind: 'list', entryKind: 'swap', legs: inOrder, counterparty: null, fee };
  }
  return { kind: 'list', entryKind, legs, counterparty, fee };
}

/**
 * An absent transaction leaves no verdict, so the merge stops before it and
 * the next page asks again; from ABSENT_TRIES on this instance on it is
 * counted unreadable, so one missing transaction can't stop the listing.
 * It is still asked for each time, and listed once the node has it.
 */
function afterAbsence(caches: ChainCaches, key: string): Verdict | null {
  const tries = (caches.absences.get(key) ?? 0) + 1;
  // Put back at the end, which marks it as the last one asked for.
  caches.absences.delete(key);
  caches.absences.set(key, tries);
  // A Map keeps insertion order: past 5,000 the oldest is forgotten.
  if (caches.absences.size > 5_000)
    caches.absences.delete(caches.absences.keys().next().value ?? '');
  return tries >= ABSENT_TRIES ? { kind: 'skip', reason: 'unreadable' } : null;
}

/** Raised by a read past the page's budget: never cached. The merge stops there, and the next page reads it. */
class OverBudget extends Error {
  override readonly name = 'OverBudget';
}

export interface VerdictRequest {
  readonly own: OwnAccounts;
  /** Signatures the user's ledger has: listed from the ledger, never read here. */
  readonly inLedger: ReadonlySet<string>;
  /**
   * The wallet's signatures of the swaps VoxSol posted and hasn't recorded
   * yet: a swap reaches the ledger only once its amounts are read back, so
   * for a moment the chain has it and the ledger doesn't. Such a
   * transaction is the user's swap, not money that left outside VoxSol.
   */
  readonly swaps: ReadonlySet<string>;
}

export interface VerdictsRead {
  readonly verdicts: ReadonlyMap<string, Verdict>;
  /** Whether a read that was made gave no verdict. One the budget left for the next page didn't fail. */
  readonly failed: boolean;
}

/**
 * A verdict for each signature that needs none of the chain (the ledger
 * has it, or it failed) and for as many of the rest, newest first, as the
 * budget reads or the caches hold. A read that fails, or isn't made, leaves
 * no verdict, and the merge stops there.
 */
export async function readVerdicts(
  chain: ActivityChain,
  caches: ChainCaches,
  infos: readonly SignatureInfo[],
  request: VerdictRequest,
): Promise<VerdictsRead> {
  const verdicts = new Map<string, Verdict>();
  const toRead: string[] = [];
  for (const info of infos) {
    if (request.inLedger.has(info.signature))
      verdicts.set(info.signature, { kind: 'skip', reason: 'ledger' });
    else if (info.failed) verdicts.set(info.signature, { kind: 'skip', reason: 'failed' });
    else toRead.push(info.signature);
  }
  let budget = TRANSACTION_READS_PER_PAGE;
  const load = async (signature: string): Promise<Verdict> => {
    if (budget <= 0) throw new OverBudget();
    budget -= 1;
    return verdictOf(await chain.transaction(signature), request);
  };
  // A verdict depends on which allowances are known to be the user's: a new one asks again.
  const { wallet, allowances } = request.own;
  const whose = `${wallet}|${allowances.map(({ n }) => n).join(',')}`;
  let failed = false;
  const one = async (signature: string) => {
    const key = `${whose}|${signature}`;
    const verdict = await caches
      .verdicts(key, () => load(signature))
      .catch((error: unknown) => {
        if (error instanceof OverBudget) return null;
        const counted = error instanceof Absent ? afterAbsence(caches, key) : null;
        if (counted === null) failed = true;
        return counted;
      });
    if (verdict !== null) verdicts.set(signature, verdict);
  };
  await inTurns(toRead, READ_CONCURRENCY, one);
  return { verdicts, failed };
}

/** Runs `work` over `items` in order, at most `width` at a time. Never rejects. */
async function inTurns<T>(items: readonly T[], width: number, work: (item: T) => Promise<void>) {
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      if (item !== undefined) await work(item).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, lane));
}
