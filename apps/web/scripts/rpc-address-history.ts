/**
 * Asks the browser's Solana RPC whether it still lists, for an address, a
 * transaction of a chosen age, exactly as the app asks when it looks for a
 * swap someone else paid for (getSignaturesForAddress at `finalized`, over
 * the app's own validating transport, paging back with `before`), and
 * prints only "found", "not found" or "undecided". This is how the address
 * history window each endpoint gets in src/features/chain/endpoints.ts
 * (RPC_ADDRESS_HISTORY_BLOCKS) is measured. Not run in CI: it calls the
 * network. It only reads.
 *
 *   pnpm --filter @voxsol/web rpc:address-history --age <slots> [--from <url>]
 *
 * It asks the first endpoint of NEXT_PUBLIC_SOLANA_RPC_URLS in this
 * process's environment (PublicNode's when unset). It takes the block at
 * least `age` slots behind that endpoint's finalized slot (found with
 * getBlock on --from, an endpoint that keeps old blocks, such as
 * https://api.mainnet-beta.solana.com; the endpoint itself when not given),
 * and for its first few transactions, each one's fee payer: it lists that
 * address back until it meets the transaction (found), passes the block's
 * slot without it (not found), or runs out of pages (tries the next one;
 * "undecided" when none fits). It never prints an address, a signature or
 * a slot: only the age asked for and the answer.
 */
// Node runs this file as it is, so the imports name the .ts files.
import { isAddress, isSignature } from '@solana/kit';
import { z } from 'zod';
import { readSolanaRpcUrls } from '../src/features/chain/endpoints.ts';
import { parseJsonWithBigInts, stringifyJsonWithBigInts } from '../src/features/chain/json.ts';
import { callRpc } from '../src/features/chain/json-rpc.ts';
import type { WalletSignature } from '../src/features/chain/swap-reads.ts';

const BLOCKS_TRIED = 20;
const CANDIDATES = 5;
const PAGE = 1000;
const PAGES = 10;

const Candidate = z.object({
  signatures: z.array(z.string().refine((value) => isSignature(value))).min(1),
  accountKeys: z
    .array(
      z.object({ pubkey: z.string().refine((value) => isAddress(value)), signer: z.boolean() }),
    )
    .min(1),
});
const Block = z.object({
  result: z
    .object({ transactions: z.array(z.object({ transaction: Candidate })) })
    .nullable()
    .optional(),
});

type Pick = { readonly signature: string; readonly address: string };

function argument(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

/** The block at `slot`'s first transactions, each with its fee payer, or null for a skipped slot. */
async function picksAt(from: string, slot: bigint): Promise<Pick[] | null> {
  const config = {
    commitment: 'finalized',
    encoding: 'json',
    transactionDetails: 'accounts',
    rewards: false,
    maxSupportedTransactionVersion: 0,
  };
  const response = await fetch(from, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: stringifyJsonWithBigInts({
      jsonrpc: '2.0',
      id: 1,
      method: 'getBlock',
      params: [slot, config],
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const parsed = Block.safeParse(parseJsonWithBigInts(await response.text()));
  const transactions = parsed.success ? (parsed.data.result?.transactions ?? []) : [];
  if (transactions.length === 0) return null;
  return transactions.slice(0, CANDIDATES).flatMap(({ transaction }) => {
    const [signature] = transaction.signatures;
    const payer = transaction.accountKeys.find((key) => key.signer);
    return signature === undefined || payer === undefined
      ? []
      : [{ signature, address: payer.pubkey }];
  });
}

/** Whether `address`'s listing reaches `pick`: found, not found, or undecided (too busy to page back). */
async function reaches(urls: readonly string[], pick: Pick, slot: bigint): Promise<string> {
  let before: string | null = null;
  for (let page = 0; page < PAGES; page += 1) {
    const config: Record<string, unknown> = { commitment: 'finalized', limit: PAGE };
    if (before !== null) config.before = before;
    const answer = await callRpc(urls, 'getSignaturesForAddress', [pick.address, config]);
    if (!answer.ok) return `no usable answer (${answer.failure})`;
    const entries: readonly WalletSignature[] = answer.value;
    if (entries.some((entry) => entry.signature === pick.signature)) return 'found';
    const last: WalletSignature | undefined = entries.at(-1);
    if (last === undefined || last.slot < slot || entries.length < PAGE) return 'not found';
    before = last.signature;
  }
  return 'undecided';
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
  const start = point.value.absoluteSlot - BigInt(age);
  let verdict = 'undecided';
  for (let back = 0n; back < BigInt(BLOCKS_TRIED) && verdict === 'undecided'; back += 1n) {
    const picks = await picksAt(from, start - back);
    for (const pick of picks ?? []) {
      verdict = await reaches(urls, pick, start - back);
      if (verdict !== 'undecided') break;
    }
  }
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
