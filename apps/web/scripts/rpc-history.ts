/**
 * Asks the browser's Solana RPC whether it still knows a transaction of a
 * chosen age, exactly as the app asks after a signature
 * (getSignatureStatuses with the history searched, over the app's own
 * validating transport), and prints only "found" or "not found". This is
 * how the history window each endpoint gets in
 * src/features/chain/endpoints.ts is measured. Not run in CI: it calls the
 * network. It only reads.
 *
 *   pnpm --filter @voxsol/web rpc:history --age <slots> [--from <url>]
 *   pnpm --filter @voxsol/web rpc:history --signature <signature>
 *
 * It asks the first endpoint of NEXT_PUBLIC_SOLANA_RPC_URLS in this
 * process's environment (PublicNode's when unset). With --age it takes a
 * transaction from the first block at least that many slots behind that
 * endpoint's finalized slot, found with getBlock on --from: an endpoint
 * that keeps old blocks, such as https://api.mainnet-beta.solana.com
 * (the endpoint itself when not given). It never prints a signature, a
 * slot or any other value: only the age asked for and the answer.
 */
// Node runs this file as it is, so the imports name the .ts files.
import { isSignature } from '@solana/kit';
import * as z from 'zod';
import { readSolanaRpcUrls } from '../src/features/chain/endpoints.ts';
import { parseJsonWithBigInts, stringifyJsonWithBigInts } from '../src/features/chain/json.ts';
import { callRpc } from '../src/features/chain/json-rpc.ts';

/** Skipped slots have no block: try this many before giving up. */
const BLOCKS_TRIED = 20;

const Signature = z.string().refine((value) => isSignature(value));

const BlockSignatures = z.object({
  result: z
    .object({ signatures: z.array(Signature).min(1) })
    .nullable()
    .optional(),
});

function argument(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

/** The first transaction's signature in the block at `slot`, or null for a skipped or empty slot. */
async function signatureAt(from: string, slot: bigint): Promise<string | null> {
  const config = {
    commitment: 'finalized',
    encoding: 'json',
    transactionDetails: 'signatures',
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
  const parsed = BlockSignatures.safeParse(parseJsonWithBigInts(await response.text()));
  return parsed.success ? (parsed.data.result?.signatures[0] ?? null) : null;
}

/** A signature from about `age` slots behind the endpoint's finalized slot. */
async function signatureOfAge(urls: readonly string[], from: string, age: bigint): Promise<string> {
  const point = await callRpc(urls, 'getEpochInfo', [{ commitment: 'finalized' }]);
  if (!point.ok) throw new Error(`getEpochInfo failed: ${point.failure}`);
  const start = point.value.absoluteSlot - age;
  for (let back = 0n; back < BigInt(BLOCKS_TRIED); back += 1n) {
    const signature = await signatureAt(from, start - back);
    if (signature !== null) return signature;
  }
  throw new Error(`no block with a transaction in ${String(BLOCKS_TRIED)} slots`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const urls = readSolanaRpcUrls(process.env).slice(0, 1);
  if (urls.length === 0) throw new Error('NEXT_PUBLIC_SOLANA_RPC_URLS is malformed.');
  const given = argument(args, '--signature');
  const age = argument(args, '--age');
  if (given === undefined && (age === undefined || !/^[1-9][0-9]{0,11}$/.test(age))) {
    throw new Error('Give --age <slots> or --signature <signature>.');
  }
  const signature =
    given ??
    (await signatureOfAge(urls, argument(args, '--from') ?? urls[0] ?? '', BigInt(age ?? 0)));
  if (!Signature.safeParse(signature).success) throw new Error('That is not a signature.');
  const params = [[signature], { searchTransactionHistory: true }];
  const answer = await callRpc(urls, 'getSignatureStatuses', params);
  const label = age === undefined ? 'the given signature' : `about ${age} slots old`;
  const verdict = answer.ok
    ? answer.value.value[0] === null
      ? 'not found'
      : 'found'
    : `no usable answer (${answer.failure})`;
  process.stdout.write(`${label}: ${verdict}\n`);
}

try {
  await main();
} catch (error) {
  process.stderr.write(
    `rpc:history failed: ${error instanceof Error ? error.message : 'non-error'}\n`,
  );
  process.exitCode = 1;
}
