import { getTransferSolInstruction } from '@solana-program/system';
import {
  getCloseAccountInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  getSyncNativeInstruction,
} from '@solana-program/token';
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
} from '@solana/kit';
import { ata, defaultRoute, poolFor, route, type Pool } from '@voxsol/allowance/testing';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { LiteNode } from '@/features/allowance/test/lite-node';
import { GAS_SPONSOR, priorityFee } from '@/features/swap/test/swap-fixtures';

/** What a token is worth in cents, as the prices of whole-app.tsx and the SOL feed have it. */
const CENTS: Readonly<Record<TokenSymbol, bigint>> = { SOL: 15_000n, USDC: 100n, USDT: 100n };
const BPS = 10_000n;
/** Jupiter's own fee with SOL on either side. Between stablecoins it takes none. */
const SOL_FEE_BPS = 2;
const PRIORITY_FEE = 20_000n;
/** For how many blocks an order can land. */
const ORDER_LIFE = 150n;

export const mintOf = (token: TokenSymbol) => TOKENS[token].mint as Address;

/** `amount` less `bps` of it, rounded down as the program does it. */
export const less = (amount: bigint, bps: number) => (amount * (BPS - BigInt(bps))) / BPS;

/** The swap VoxSol asks for. */
export interface Asked {
  readonly wallet: Address;
  readonly from: TokenSymbol;
  readonly to: TokenSymbol;
  readonly amount: bigint;
}

/** How Jupiter quotes and builds it. */
export interface Terms {
  /** How far below the market's price it quotes, in basis points. */
  readonly below: number;
  readonly slippageBps: number;
  /** Jupiter's gas sponsor pays the network fee, as it does on some swaps. */
  readonly gasless: boolean;
  /** Changes what the transaction does, as an exchange that steals would. */
  readonly forge: ((instructions: readonly Instruction[]) => readonly Instruction[]) | null;
}

export interface Order extends Asked {
  readonly requestId: string;
  readonly quoted: bigint;
  readonly feeBps: number;
  /** The transaction, unsigned, in base64. */
  readonly wire: string;
}

/** What Jupiter quotes: the market's price, less how far it sits below it and its own fee. */
export function quoteOf({ from, to, amount }: Asked, below: number, feeBps: number): bigint {
  const worth = amount * CENTS[from] * 10n ** BigInt(TOKENS[to].decimals);
  const market = worth / (CENTS[to] * 10n ** BigInt(TOKENS[from].decimals));
  return less(less(market, below), feeBps);
}

/** Opens the wallet's own account for a token, unless it is open. */
export async function opening({ wallet }: Asked, token: TokenSymbol): Promise<Instruction> {
  const mint = mintOf(token);
  const at = await ata(wallet, mint);
  return getCreateAssociatedTokenIdempotentInstruction({
    payer: createNoopSigner(wallet),
    ata: at,
    owner: wallet,
    mint,
  });
}

/** The route itself: Jupiter's route_v2, through the pool. */
export async function routed(
  asked: Asked,
  pool: Pool,
  figures: Pick<Order, 'quoted' | 'feeBps'> & Pick<Terms, 'slippageBps'>,
): Promise<Instruction> {
  const [sourceMint, destinationMint] = [mintOf(asked.from), mintOf(asked.to)];
  const source = await ata(asked.wallet, sourceMint);
  const destination = await ata(asked.wallet, destinationMint);
  return route({
    ...defaultRoute({ wallet: asked.wallet, source, destination, sourceMint, destinationMint }),
    inAmount: asked.amount,
    quotedOutAmount: figures.quoted,
    slippageBps: figures.slippageBps,
    platformFeeBps: figures.feeBps,
    pools: poolFor(pool, sourceMint, destinationMint),
  });
}

/** SOL travels as wrapped SOL: into the wallet's own account before the route, and out of it after. */
async function around(node: LiteNode, asked: Asked, swap: Instruction): Promise<Instruction[]> {
  const { wallet, from, to, amount } = asked;
  const owner = createNoopSigner(wallet);
  const wrapped = await ata(wallet, mintOf('SOL'));
  const wrap = [
    await opening(asked, 'SOL'),
    getTransferSolInstruction({ source: owner, destination: wrapped, amount }),
    getSyncNativeInstruction({ account: wrapped }),
  ];
  const opened = node.svm.getAccount(await ata(wallet, mintOf(to))).exists;
  const unwrap = getCloseAccountInstruction({ account: wrapped, destination: wallet, owner });
  return [
    ...(from === 'SOL' ? wrap : []),
    ...(opened ? [] : [await opening(asked, to)]),
    swap,
    ...(from === 'SOL' || to === 'SOL' ? [unwrap] : []),
  ];
}

function wireOf(node: LiteNode, payer: Address, instructions: readonly Instruction[]): string {
  const lifetime = { blockhash: node.svm.latestBlockhash(), lastValidBlockHeight: 0n };
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (draft) => setTransactionMessageFeePayer(payer, draft),
    (draft) => setTransactionMessageLifetimeUsingBlockhash(lifetime, draft),
    (draft) => appendTransactionMessageInstructions([...instructions], draft),
  );
  return getBase64EncodedWireTransaction(compileTransaction(message));
}

/** For tests: an order as Jupiter builds one, on the pool its stand-in has on the test chain. */
export async function orderFor(
  node: LiteNode,
  pool: Pool,
  asked: Asked,
  terms: Terms,
  requestId: string,
): Promise<Order> {
  const feeBps = asked.from === 'SOL' || asked.to === 'SOL' ? SOL_FEE_BPS : 0;
  const quoted = quoteOf(asked, terms.below, feeBps);
  const swap = await routed(asked, pool, { quoted, feeBps, slippageBps: terms.slippageBps });
  const honest = [...priorityFee(PRIORITY_FEE), ...(await around(node, asked, swap))];
  const instructions = terms.forge === null ? honest : terms.forge(honest);
  const wire = wireOf(node, terms.gasless ? GAS_SPONSOR : asked.wallet, instructions);
  return { ...asked, requestId, quoted, feeBps, wire };
}

/** The /order answer, as the live API sends it (read 11 Dec 2026). */
export function orderJson(node: LiteNode, order: Order, terms: Terms) {
  const payer = terms.gasless ? GAS_SPONSOR : order.wallet;
  const feeMint = mintOf(order.to);
  return {
    mode: 'manual',
    inputMint: mintOf(order.from),
    outputMint: mintOf(order.to),
    inAmount: order.amount.toString(),
    outAmount: order.quoted.toString(),
    otherAmountThreshold: less(order.quoted, terms.slippageBps).toString(),
    swapMode: 'ExactIn',
    slippageBps: terms.slippageBps,
    routePlan: [{ swapInfo: { label: 'Test Pool' } }],
    feeMint,
    feeBps: order.feeBps,
    platformFee: { feeBps: order.feeBps, feeMint },
    signatureFeeLamports: 5_000,
    signatureFeePayer: payer,
    prioritizationFeeLamports: Number(PRIORITY_FEE),
    prioritizationFeePayer: payer,
    rentFeeLamports: 0,
    rentFeePayer: order.wallet,
    router: 'metis',
    transactionVersion: 0,
    transaction: order.wire,
    lastValidBlockHeight: (node.svm.getClock().slot + ORDER_LIFE).toString(),
    gasless: terms.gasless,
    requestId: order.requestId,
    taker: order.wallet,
  };
}
