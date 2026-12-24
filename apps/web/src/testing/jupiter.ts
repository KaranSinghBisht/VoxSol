import {
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getPublicKeyFromAddress,
  getSignatureFromTransaction,
  getTransactionDecoder,
  lamports,
  verifySignature,
  type Address,
  type Transaction,
} from '@solana/kit';
import {
  ata,
  lamportsOf,
  makePool,
  moveMarket,
  tokenBalance,
  type Pool,
} from '@voxsol/allowance/testing';
import { tokenForMint } from '@voxsol/intents/tokens';
import { NODE_URL, type LiteNode } from '@/features/allowance/test/lite-node';
import { GAS_SPONSOR } from '@/features/swap/test/swap-fixtures';
import { buildAskedBy, buildJson, type BuildAsked, type Exchange } from './jupiter-build';
import { mintOf, orderFor, orderJson, type Asked, type Order, type Terms } from './jupiter-order';

type Settable<T> = { -readonly [Key in keyof T]: T[Key] };

/** Jupiter's codes for a swap it will not take (packages/solana/src/jupiter/execute-outcome.ts). */
const UNKNOWN_ORDER = -1;
const CHANGED = -2;
const UNSIGNED = -1003;
const NOT_LANDED = -1000;
const INSUFFICIENT_FUNDS = 1;

export interface Jupiter extends Settable<Terms> {
  /** Answers https://api.jup.ag/swap/v2 as Jupiter documents it. */
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** Every order given, oldest first. */
  readonly orders: Order[];
  /** Every signed swap handed over, in base64. */
  readonly executed: string[];
  /** Every route asked for as instructions, for the AI allowance, oldest first. */
  readonly builds: BuildAsked[];
  /** What those go through: the first that was not left out. */
  exchanges: readonly Exchange[];
  /** Answers every order with this HTTP status, or as one it could not build for this reason. */
  refuses: { readonly status: number } | { readonly errorCode: number } | null;
  /** Lands a signed swap and says so; lands it and never answers; or loses it and never answers. */
  handling: 'lands' | 'silent' | 'lost';
  /** From now on its pool pays this much less than it quoted, in basis points. */
  readonly market: (worseBps: number) => void;
}

/** What an /order asks for. VoxSol may name the swap and leave routers out: nothing else. */
function askedBy(url: string): Asked {
  const asked = Object.fromEntries(new URL(url).searchParams);
  const { inputMint = '', outputMint = '', amount = '', taker, excludeRouters, ...more } = asked;
  const [from, to] = [tokenForMint(inputMint), tokenForMint(outputMint)];
  if (from === null || to === null || excludeRouters !== 'dflow,okx' || Object.keys(more).length) {
    throw new Error(`Jupiter was asked for something else: ${url}`);
  }
  return { wallet: taker as Address, from, to, amount: BigInt(amount) };
}

/** Whether the wallet has what it wants to give. Jupiter prices the swap either way. */
async function affords({ svm }: LiteNode, { wallet, from, amount }: Asked): Promise<boolean> {
  if (from === 'SOL') return lamportsOf(svm, wallet) > amount;
  return tokenBalance(svm, await ata(wallet, mintOf(from))) >= amount;
}

const decode = (wire: string) => getTransactionDecoder().decode(getBase64Encoder().encode(wire));

/** Why Jupiter will not take a signed swap: another message than the order's, or no signature on it. */
async function refusalOf(signed: Transaction, order: Order): Promise<number | null> {
  const { messageBytes } = decode(order.wire);
  if (Buffer.compare(Buffer.from(signed.messageBytes), Buffer.from(messageBytes)) !== 0) {
    return CHANGED;
  }
  const signature = signed.signatures[order.wallet];
  if (signature === null || signature === undefined) return UNSIGNED;
  const key = await getPublicKeyFromAddress(order.wallet);
  return (await verifySignature(key, signature, signed.messageBytes)) ? null : UNSIGNED;
}

/** With the sponsor's signature, where it pays. Only Jupiter can make a real one: this is bytes. */
function completed(signed: Transaction, count: number): Transaction {
  if (!(GAS_SPONSOR in signed.signatures)) return signed;
  const signatures = { ...signed.signatures, [GAS_SPONSOR]: new Uint8Array(64).fill(count) };
  return { ...signed, signatures };
}

/** Posts a transaction to the test chain, and says whether it took it. */
async function post(node: LiteNode, transaction: Transaction): Promise<boolean> {
  const params = [getBase64EncodedWireTransaction(transaction), { encoding: 'base64' }];
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'sendTransaction', params });
  const answer = await node.fetch(NODE_URL, { method: 'POST', body });
  return 'result' in ((await answer.json()) as object);
}

/** GET /order: the quote and its transaction, or why there is none. */
async function order(
  node: LiteNode,
  pool: Pool,
  jupiter: Jupiter,
  asked: Asked,
): Promise<Response> {
  const { refuses, orders } = jupiter;
  if (refuses !== null && 'status' in refuses) {
    return Response.json({ error: 'refused' }, { status: refuses.status });
  }
  const made = await orderFor(node, pool, asked, jupiter, `order-${String(orders.length + 1)}`);
  const said = orderJson(node, made, jupiter);
  const missing = (await affords(node, asked)) ? null : { errorCode: INSUFFICIENT_FUNDS };
  const unbuilt = refuses ?? missing;
  if (unbuilt !== null) return Response.json({ ...said, ...unbuilt, transaction: '' });
  orders.push(made);
  return Response.json(said);
}

/** GET /build: a route's own instructions, for VoxSol to put in a transaction of its own. */
async function build(node: LiteNode, pool: Pool, jupiter: Jupiter, url: string): Promise<Response> {
  const { refuses, builds, exchanges } = jupiter;
  if (refuses !== null && 'status' in refuses) {
    return Response.json({ error: 'refused' }, { status: refuses.status });
  }
  const asked = buildAskedBy(url);
  builds.push(asked);
  const made = await buildJson(node, pool, asked, jupiter, exchanges);
  return made === null
    ? Response.json({ error: 'No routes found' }, { status: 400 })
    : Response.json(made);
}

/** POST /execute: takes a signed order back, and lands it. */
async function execute(node: LiteNode, jupiter: Jupiter, init?: RequestInit): Promise<Response> {
  const sent = JSON.parse(init?.body as string) as { signedTransaction: string; requestId: string };
  const said = (code: number, more = {}) =>
    Response.json({ status: code === 0 ? 'Success' : 'Failed', code, ...more });
  const given = jupiter.orders.find((each) => each.requestId === sent.requestId);
  if (given === undefined) return said(UNKNOWN_ORDER);
  const signed = decode(sent.signedTransaction);
  const refusal = await refusalOf(signed, given);
  if (refusal !== null) return said(refusal);
  jupiter.executed.push(sent.signedTransaction);
  if (jupiter.handling === 'lost') throw new Error('socket hang up');
  const whole = completed(signed, jupiter.executed.length);
  const landed = await post(node, whole);
  if (jupiter.handling === 'silent') throw new Error('socket hang up');
  if (!landed) return said(NOT_LANDED);
  const slot = node.svm.getClock().slot.toString();
  return said(0, { signature: getSignatureFromTransaction(whole), slot });
}

/**
 * For tests: Jupiter's Swap API (https://api.jup.ag/swap/v2), over the
 * stand-in at Jupiter's address on the test chain. It quotes at the
 * market's price and builds the transaction as Jupiter does, so what a
 * person signs is what runs, and money moves only if it does.
 */
export async function openJupiter(node: LiteNode): Promise<Jupiter> {
  const pool = await makePool(node.svm);
  node.svm.airdrop(GAS_SPONSOR, lamports(1_000_000_000n));
  const jupiter: Jupiter = {
    below: 2,
    slippageBps: 10,
    gasless: false,
    forge: null,
    refuses: null,
    handling: 'lands',
    orders: [],
    executed: [],
    builds: [],
    exchanges: [{ name: 'Test Pool' }],
    market: (worseBps) => {
      moveMarket(node.svm, pool, worseBps);
    },
    fetch: async (url, init) => {
      if (!new Headers(init?.headers).has('x-api-key')) return new Response('{}', { status: 401 });
      if (url.includes('/execute')) return execute(node, jupiter, init);
      if (url.includes('/build')) return build(node, pool, jupiter, url);
      return order(node, pool, jupiter, askedBy(url));
    },
  };
  return jupiter;
}
