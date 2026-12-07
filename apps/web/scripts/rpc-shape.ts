/**
 * Prints the shape of the answers the browser's Solana RPC gives, so the
 * schemas in src/features/chain/rpc-schemas.ts can be checked against a
 * real endpoint. Not run in CI: it calls the network.
 *
 *   pnpm --filter @voxsol/web rpc:shape [--payer <address>]
 *
 * It uses the first endpoint of NEXT_PUBLIC_SOLANA_RPC_URLS in this
 * process's environment (PublicNode's when unset) and only reads: the latest
 * blockhash, the finalized point (getEpochInfo), three accounts, and a
 * simulation of a 0.001 SOL transfer that
 * nobody signs (sigVerify off), so nothing is sent and nothing can land. The
 * simulation's fee payer is a fresh address unless --payer names a funded
 * one; a fresh one makes the simulation fail with AccountNotFound, which
 * still shows the answer's shape, but not a successful simulation's.
 *
 * It prints field paths and types only, never a value: no balance, address,
 * blockhash or key appears in the output. After each raw shape it says
 * whether the app's own validating transport accepted the same call.
 */
import { getTransferSolInstruction } from '@solana-program/system';
import {
  address,
  appendTransactionMessageInstruction,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
} from '@solana/kit';
// Node runs this file as it is, so the imports name the .ts files.
import { readSolanaRpcUrls } from '../src/features/chain/endpoints.ts';
import { parseJsonWithBigInts, stringifyJsonWithBigInts } from '../src/features/chain/json.ts';
import { callRpc } from '../src/features/chain/json-rpc.ts';
import type { RpcMethod } from '../src/features/chain/rpc-schemas.ts';

/** The USDC mint: a token account owned by the Token program. */
const USDC_MINT = address('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
/** The System program: an executable account. */
const SYSTEM_PROGRAM = address('11111111111111111111111111111111');

/** Every path in `value` with the types seen there, e.g. "value.accounts[]: object | null". */
function shapeOf(value: unknown, path: string, out: Map<string, Set<string>>): void {
  const seen = out.get(path) ?? new Set<string>();
  out.set(path, seen);
  if (value === null) seen.add('null');
  else if (typeof value === 'bigint') seen.add('integer');
  else if (Array.isArray(value)) {
    seen.add(`array(${String(value.length)})`);
    for (const item of value.slice(0, 5)) shapeOf(item, `${path}[]`, out);
  } else if (typeof value === 'object') {
    seen.add('object');
    for (const [key, item] of Object.entries(value)) shapeOf(item, `${path}.${key}`, out);
  } else seen.add(typeof value);
}

function printShape(title: string, value: unknown): void {
  const out = new Map<string, Set<string>>();
  shapeOf(value, 'result', out);
  process.stdout.write(`\n${title}\n`);
  for (const [path, types] of out) process.stdout.write(`  ${path}: ${[...types].join(' | ')}\n`);
}

/** The raw result of one call, integers as bigints, or a fixed description of what went wrong. */
async function rawCall(url: string, method: string, params: readonly unknown[]): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: stringifyJsonWithBigInts({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = parseJsonWithBigInts(await response.text());
  return { httpStatus: BigInt(response.status), body };
}

async function compare(
  urls: readonly string[],
  method: RpcMethod,
  params: readonly unknown[],
): Promise<void> {
  const raw = await rawCall(urls[0] ?? '', method, params);
  printShape(`${method}, as the endpoint answered`, raw);
  const validated = await callRpc(urls.slice(0, 1), method, params);
  process.stdout.write(
    `  -> the app's transport: ${validated.ok ? 'accepted' : `refused (${validated.failure})`}\n`,
  );
}

async function simulation(
  payer: Address,
  blockhash: Blockhash,
): Promise<{ wire: string; recipient: Address }> {
  const recipient = await generateKeyPairSigner();
  const transfer = getTransferSolInstruction({
    source: createNoopSigner(payer),
    destination: recipient.address,
    // Above the rent-exempt minimum of a new account, so a funded payer's simulation succeeds.
    amount: 1_000_000n,
  });
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (draft) => setTransactionMessageFeePayer(payer, draft),
    (draft) =>
      setTransactionMessageLifetimeUsingBlockhash({ blockhash, lastValidBlockHeight: 0n }, draft),
    (draft) => appendTransactionMessageInstruction(transfer, draft),
  );
  const wire = getBase64EncodedWireTransaction(compileTransaction(message));
  return { wire, recipient: recipient.address };
}

async function payerFrom(args: readonly string[]): Promise<Address> {
  const index = args.indexOf('--payer');
  const given = index >= 0 ? args[index + 1] : undefined;
  return given === undefined ? (await generateKeyPairSigner()).address : address(given);
}

async function main(): Promise<void> {
  const urls = readSolanaRpcUrls(process.env);
  if (urls.length === 0) throw new Error('NEXT_PUBLIC_SOLANA_RPC_URLS is malformed.');
  process.stdout.write(
    `Read-only calls to the first configured endpoint (${String(urls.length)} configured).\n`,
  );
  const latest = await callRpc(urls.slice(0, 1), 'getLatestBlockhash', [
    { commitment: 'confirmed' },
  ]);
  await compare(urls, 'getLatestBlockhash', [{ commitment: 'confirmed' }]);
  if (!latest.ok) throw new Error(`getLatestBlockhash failed: ${latest.failure}`);
  await compare(urls, 'getEpochInfo', [{ commitment: 'finalized' }]);
  const empty = (await generateKeyPairSigner()).address;
  const accountsConfig = { commitment: 'confirmed', encoding: 'base64' };
  await compare(urls, 'getMultipleAccounts', [[USDC_MINT, SYSTEM_PROGRAM, empty], accountsConfig]);
  const payer = await payerFrom(process.argv.slice(2));
  const { wire, recipient } = await simulation(payer, latest.value.value.blockhash);
  const config = {
    encoding: 'base64',
    commitment: 'confirmed',
    sigVerify: false,
    replaceRecentBlockhash: false,
    minContextSlot: latest.value.context.slot,
    accounts: { addresses: [payer, recipient], encoding: 'base64' },
  };
  await compare(urls, 'simulateTransaction', [wire, config]);
}

try {
  await main();
} catch (error) {
  process.stderr.write(`rpc:shape failed: ${error instanceof Error ? error.name : 'non-error'}\n`);
  process.exitCode = 1;
}
