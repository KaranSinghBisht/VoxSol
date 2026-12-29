/**
 * Asks the browser's Solana RPC whether it still lists, for an address, a
 * transaction of a chosen age, exactly as the app asks when it looks for a
 * swap someone else paid for (getSignaturesForAddress at `finalized`, over
 * the app's own validating transport, paging back with `before`). This is
 * how the address history window each endpoint gets in
 * src/features/chain/endpoints.ts (RPC_ADDRESS_HISTORY_BLOCKS) is measured.
 * Not run in CI: it calls the network. It only reads.
 *
 *   pnpm --filter @voxsol/web rpc:address-history --age <slots> [--from <url>]
 *
 * It asks the first endpoint of NEXT_PUBLIC_SOLANA_RPC_URLS in this
 * process's environment (PublicNode's when unset). It reads blocks from
 * `age` slots behind that endpoint's finalized slot, one slot further back
 * each time (getBlock on --from, an endpoint that keeps old blocks, such as
 * https://api.mainnet-beta.solana.com; the endpoint itself when not given).
 * In each block it skips vote transactions and tries fee payers seen once in
 * the block first. One page of a payer's history shows whether it is quiet
 * enough to be listed back that far within ten pages; a busy one is dropped
 * for the next. A quiet one is listed back until the transaction shows
 * (found) or the listing passes its slot or ends without it (not found).
 * Calls are paced, and a rate limit is waited out twice before the answer is
 * "rate limited". It prints the age asked for and one answer: found, not
 * found, rate limited, no usable answer (with the failure), or undecided
 * (with how many blocks and fee payers it tried). Never an address, a
 * signature or a slot.
 */
// Node runs this file as it is, so the imports name the .ts files.
import { isAddress, isSignature } from '@solana/kit';
import * as z from 'zod';
import { readSolanaRpcUrls } from '../src/features/chain/endpoints.ts';
import { parseJsonWithBigInts, stringifyJsonWithBigInts } from '../src/features/chain/json.ts';
import { callRpc } from '../src/features/chain/json-rpc.ts';
import type { WalletSignature } from '../src/features/chain/swap-reads.ts';

const VOTE_PROGRAM = 'Vote111111111111111111111111111111111111111';
const BLOCKS_TRIED = 40;
const PAYERS_PER_BLOCK = 4;
const MAX_LISTINGS = 80;
const PAGE = 1000;
const PAGES = 10;
const PACE_MS = 300;
const RATE_LIMIT_WAITS_MS = [5_000, 15_000] as const;
const RATE_LIMIT_CODES: readonly bigint[] = [429n, -32429n];

/**
 * One transaction of the block: only its signatures and fee payer are used,
 * which every version carries alike ("legacy", 0 or 1; the JSON reader
 * makes numbers bigints).
 */
const Entry = z.object({
  version: z.union([z.literal('legacy'), z.bigint()]).optional(),
  transaction: z.object({
    signatures: z.array(z.string().refine((value) => isSignature(value))).min(1),
    accountKeys: z
      .array(
        z.object({ pubkey: z.string().refine((value) => isAddress(value)), signer: z.boolean() }),
      )
      .min(1),
  }),
});
const Block = z.object({
  result: z
    .object({ transactions: z.array(z.unknown()) })
    .nullable()
    .optional(),
  error: z.object({ code: z.bigint() }).optional(),
});

type Pick = { readonly signature: string; readonly address: string };
type Read<T> =
  | { readonly kind: 'read'; readonly value: T }
  | { readonly kind: 'limited' }
  | { readonly kind: 'failed'; readonly failure: string };
type Verdict = 'found' | 'not found' | 'too busy' | 'rate limited' | `no usable answer (${string})`;
interface Tally {
  blocks: number;
  unreadable: number;
  payers: number;
  listings: number;
}

function argument(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** One call, paced, a rate limit waited out twice before it stands. */
async function paced<T>(call: () => Promise<Read<T>>): Promise<Read<T>> {
  await pause(PACE_MS);
  let read = await call();
  for (const wait of RATE_LIMIT_WAITS_MS) {
    if (read.kind !== 'limited') return read;
    await pause(wait);
    read = await call();
  }
  return read;
}

/** The block's fee payers outside vote transactions, those seen once first, each with its first transaction. */
function picksOf(transactions: readonly unknown[]): Pick[] {
  const payers = new Map<string, { signature: string; count: number }>();
  for (const item of transactions) {
    const parsed = Entry.safeParse(item);
    if (!parsed.success) continue;
    const { signatures, accountKeys } = parsed.data.transaction;
    if (accountKeys.some((key) => key.pubkey === VOTE_PROGRAM)) continue;
    const payer = accountKeys.find((key) => key.signer)?.pubkey;
    const [signature] = signatures;
    if (payer === undefined || signature === undefined) continue;
    const seen = payers.get(payer);
    payers.set(payer, { signature: seen?.signature ?? signature, count: (seen?.count ?? 0) + 1 });
  }
  return [...payers]
    .map(([address, { signature, count }]) => ({ address, signature, count }))
    .sort((a, b) => a.count - b.count)
    .slice(0, PAYERS_PER_BLOCK)
    .map(({ address, signature }) => ({ address, signature }));
}

/** The block at `slot` from `from`: its picks, a rate limit, or why it can't be read (a skipped slot, say). */
async function blockAt(from: string, slot: bigint): Promise<Read<Pick[]>> {
  const config = {
    commitment: 'finalized',
    encoding: 'json',
    transactionDetails: 'accounts',
    rewards: false,
    // Mainnet blocks hold version 1 transactions now; asking for at most 0
    // fails the whole block (-32015).
    maxSupportedTransactionVersion: 1,
  };
  const body = stringifyJsonWithBigInts({
    jsonrpc: '2.0',
    id: 1,
    method: 'getBlock',
    params: [slot, config],
  });
  try {
    const response = await fetch(from, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 429) {
      await response.body?.cancel();
      return { kind: 'limited' };
    }
    const parsed = Block.safeParse(parseJsonWithBigInts(await response.text()));
    if (!parsed.success) return { kind: 'failed', failure: 'malformed' };
    const { result, error } = parsed.data;
    if (error !== undefined && RATE_LIMIT_CODES.includes(error.code)) return { kind: 'limited' };
    if (result === null || result === undefined) return { kind: 'failed', failure: 'no block' };
    return { kind: 'read', value: picksOf(result.transactions) };
  } catch {
    // A network failure, a timeout or a body that isn't JSON. The error
    // isn't printed: it can quote the URL, which may carry a key.
    return { kind: 'failed', failure: 'unreachable' };
  }
}

/** One page of `address`'s history through the app's transport, telling a rate limit apart. */
async function listPage(
  urls: readonly string[],
  address: string,
  before: string | null,
): Promise<Read<readonly WalletSignature[]>> {
  const seen = { limited: false };
  const watched: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (response.status === 429) seen.limited = true;
    return response;
  };
  const config: Record<string, unknown> = { commitment: 'finalized', limit: PAGE };
  if (before !== null) config.before = before;
  const answer = await callRpc(urls, 'getSignaturesForAddress', [address, config], {
    fetch: watched,
  });
  if (answer.ok) return { kind: 'read', value: answer.value };
  return seen.limited ? { kind: 'limited' } : { kind: 'failed', failure: answer.failure };
}

/** Whether a listing whose first page reached back to `reached` gets to `slot` within PAGES pages. */
function reachable(tip: bigint, slot: bigint, reached: bigint): boolean {
  const perPage = tip - reached;
  return perPage > 0n && tip - slot <= perPage * BigInt(PAGES);
}

/** Lists `pick`'s fee payer back to `slot`: found, not found, or too busy to get there. */
async function decide(
  urls: readonly string[],
  pick: Pick,
  at: { readonly slot: bigint; readonly tip: bigint },
  tally: Tally,
): Promise<Verdict> {
  let before: string | null = null;
  for (let page = 0; page < PAGES; page += 1) {
    tally.listings += 1;
    const cursor: string | null = before;
    const read = await paced((): Promise<Read<readonly WalletSignature[]>> =>
      listPage(urls, pick.address, cursor),
    );
    if (read.kind === 'limited') return 'rate limited';
    if (read.kind === 'failed') return `no usable answer (${read.failure})`;
    const entries: readonly WalletSignature[] = read.value;
    if (entries.some((entry) => entry.signature === pick.signature)) return 'found';
    const last: WalletSignature | undefined = entries.at(-1);
    if (last === undefined || entries.length < PAGE || last.slot < at.slot) return 'not found';
    if (page === 0 && !reachable(at.tip, at.slot, last.slot)) return 'too busy';
    before = last.signature;
  }
  return 'too busy';
}

/** The first answer a block's fee payers give, or "too busy" when none can. */
async function firstDecided(
  urls: readonly string[],
  picks: readonly Pick[],
  at: { readonly slot: bigint; readonly tip: bigint },
  tally: Tally,
): Promise<Verdict> {
  for (const pick of picks) {
    if (tally.listings >= MAX_LISTINGS) break;
    tally.payers += 1;
    const verdict = await decide(urls, pick, at, tally);
    if (verdict !== 'too busy') return verdict;
  }
  return 'too busy';
}

/** Block after block back from `start`, until a fee payer decides or the budget runs out. */
async function search(
  urls: readonly string[],
  from: string,
  start: bigint,
  tip: bigint,
): Promise<string> {
  const tally: Tally = { blocks: 0, unreadable: 0, payers: 0, listings: 0 };
  for (let back = 0n; back < BigInt(BLOCKS_TRIED) && tally.listings < MAX_LISTINGS; back += 1n) {
    const slot = start - back;
    const block = await paced(() => blockAt(from, slot));
    if (block.kind === 'limited') return 'rate limited';
    tally.blocks += 1;
    if (block.kind === 'failed') {
      tally.unreadable += 1;
      continue;
    }
    const verdict = await firstDecided(urls, block.value, { slot, tip }, tally);
    if (verdict !== 'too busy') return verdict;
  }
  return (
    `undecided (${String(tally.blocks)} blocks read, ${String(tally.unreadable)} unreadable; ` +
    `${String(tally.payers)} fee payers, each too busy to list back that far in ${String(PAGES)} pages)`
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const urls = readSolanaRpcUrls(process.env).slice(0, 1);
  if (urls.length === 0) throw new Error('NEXT_PUBLIC_SOLANA_RPC_URLS is malformed.');
  const age = argument(args, '--age');
  if (age === undefined || !/^[1-9][0-9]{0,11}$/.test(age)) throw new Error('Give --age <slots>.');
  const from = argument(args, '--from') ?? urls[0] ?? '';
  const point = await callRpc(urls, 'getEpochInfo', [{ commitment: 'finalized' }]);
  if (!point.ok) throw new Error(`getEpochInfo failed: ${point.failure}`);
  const tip = point.value.absoluteSlot;
  const verdict = await search(urls, from, tip - BigInt(age), tip);
  process.stdout.write(`about ${age} slots old: ${verdict}\n`);
}

try {
  await main();
} catch (error) {
  process.stderr.write(
    `rpc:address-history failed: ${error instanceof Error ? error.message : 'non-error'}\n`,
  );
  process.exitCode = 1;
}
