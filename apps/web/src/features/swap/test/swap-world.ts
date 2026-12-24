import {
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  partiallySignTransaction,
  type Address,
} from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { SERVER_SIGNATURES_LIMIT } from '@/features/chain/server/swap-server-chain';
import { METHODS } from '@/features/chain/rpc-schemas';
import type {
  FinalizedTransaction,
  TransactionRead,
  WalletSignature,
} from '@/features/chain/swap-reads';
import type { ListLoad } from '@/features/screening/sanctions-list';
import { screenAddresses } from '@/features/screening/screen';
import {
  BASE_FEE,
  ONE_SOL,
  scriptedRpc,
  throwawayWallet,
  TOKEN_ACCOUNT_RENT,
  type Scenario,
  type Wallet,
} from '@/features/send/test/chain-fixtures';
import { fakeChain, NOW, PRICES, type FakeChain } from '@/features/send/test/server-world';
import type { PricedSnapshot } from '@/features/send/server/deps';
import type { LogValue } from '@/observability/server-log';
import type { SwapChain, SwapServerDeps, SwapUser } from '../server/deps';
import { fakeJupiter, type FakeJupiter } from './fake-jupiter';
import { MemorySwapStore } from './memory-swap-store';
import {
  AMOUNT,
  GAS_SPONSOR,
  HELD_USDC,
  HELD_USDT,
  QUOTED,
  swapScenario,
  swapWire,
  walletAccounts,
  type SwapShape,
} from './swap-fixtures';

export { NOW };

export interface FakeSwapChain extends SwapChain {
  readonly base: FakeChain;
  /** The wallet's finalized transactions, newest first, as getSignaturesForAddress lists them. */
  listing: WalletSignature[];
  /** Finalized transactions by ID. */
  readonly transactions: Map<string, FinalizedTransaction>;
  /** getTransaction answers by ID as a node sends them, read through the app's own schema. */
  readonly answers: Map<string, unknown>;
  listingFails: boolean;
}

/**
 * What the chain answers for `signature`: a raw answer through the app's
 * own getTransaction schema (rpc-schemas.ts; it throws on a malformed one),
 * else a transaction as stored, else none.
 */
export function transactionAnswer(
  chain: Pick<FakeSwapChain, 'answers' | 'transactions'>,
  signature: string,
): TransactionRead {
  const raw = chain.answers.get(signature);
  if (raw !== undefined) return METHODS.getTransaction.parse(raw);
  return chain.transactions.get(signature) ?? null;
}

/** A swap chain over the send fakes: their reads, plus a lookup table loader and the wallet history. */
export function fakeSwapChain(scenario: Scenario): FakeSwapChain {
  const base = fakeChain(scriptedRpc(scenario));
  const chain: FakeSwapChain = {
    ...base,
    base,
    listing: [],
    transactions: new Map(),
    answers: new Map(),
    listingFails: false,
    // The send chain's own reads, which keep reading its own state.
    signatureStatus: (signature) => base.signatureStatus(signature),
    finalizedPoint: () => base.finalizedPoint(),
    blockHeight: (commitment) => base.blockHeight(commitment),
    latestBlockhash: () => base.latestBlockhash(),
    loadLookupTables: () => Promise.resolve({}),
    // Pages of SERVER_SIGNATURES_LIMIT, newest first, after `before`, as getSignaturesForAddress pages.
    walletSignatures: (_wallet, page) => {
      if (chain.listingFails) return Promise.reject(new Error('rpc down'));
      const after =
        page.before === null ? -1 : chain.listing.findIndex((e) => e.signature === page.before);
      return Promise.resolve(chain.listing.slice(after + 1, after + 1 + SERVER_SIGNATURES_LIMIT));
    },
    finalizedTransaction: (signature) =>
      Promise.resolve().then(() => transactionAnswer(chain, signature)),
  };
  return chain;
}

export interface SwapWorld {
  readonly deps: SwapServerDeps;
  readonly store: MemorySwapStore;
  readonly chain: FakeSwapChain;
  readonly jupiter: FakeJupiter;
  readonly scenario: Scenario;
  readonly logs: {
    readonly event: string;
    readonly fields: Readonly<Record<string, LogValue>>;
    /** True for a line on the info log, not the error log. */
    readonly info?: true;
  }[];
  readonly wallet: Wallet;
  readonly user: SwapUser;
  readonly listed: Set<string>;
  readonly shape: SwapShape;
  sanctions: ListLoad | null;
  prices: PricedSnapshot | 'throws';
  now: number;
}

export interface SwapWorldOptions extends Omit<SwapShape, 'wallet'> {
  readonly walletSol?: bigint;
  readonly heldUsdc?: bigint;
  readonly feeBps?: number;
  readonly router?: 'metis' | 'jupiterz' | 'dflow' | 'okx';
  readonly referral?: boolean;
  /** Jupiter's last valid block height for this order. The fake's default is 1_000_150. */
  readonly lastValidBlockHeight?: bigint;
}

export async function makeSwapWorld(options: SwapWorldOptions = {}): Promise<SwapWorld> {
  const wallet = await throwawayWallet();
  const shape: SwapShape = { ...options, wallet: wallet.address };
  const scenario = await swapScenario({ ...options, wallet: wallet.address });
  const wire = await swapWire(shape);
  const order = { ...options, wallet: wallet.address, wire };
  const world: SwapWorld = {
    store: new MemorySwapStore(() => world.now),
    chain: fakeSwapChain(scenario),
    jupiter: fakeJupiter(order),
    scenario,
    logs: [],
    wallet,
    user: { id: 'a11ce000-0000-4000-8000-000000000002', wallet: wallet.address, onboarded: true },
    listed: new Set<string>(),
    shape,
    sanctions: null,
    prices: PRICES,
    now: NOW,
    get deps() {
      return depsOf(world);
    },
  };
  return world;
}

function sanctionsFor(world: SwapWorld): ListLoad {
  return {
    ok: true,
    list: {
      publishedOn: '2026-12-05',
      fetchedAt: world.now - 60_000,
      recordCount: 18_000,
      digitalCurrencyAddressCount: 800,
      solanaAddresses: [...world.listed].sort(),
    },
  };
}

function depsOf(world: SwapWorld): SwapServerDeps {
  return {
    store: world.store,
    chain: world.chain,
    jupiter: world.jupiter.client,
    screen: (addresses) =>
      Promise.resolve(
        screenAddresses(world.sanctions ?? sanctionsFor(world), addresses, world.now),
      ),
    prices: () =>
      world.prices === 'throws'
        ? Promise.reject(new Error('jupiter down'))
        : Promise.resolve(world.prices),
    clock: () => world.now,
    log: (event, fields = {}) => {
      world.logs.push({ event, fields });
    },
    info: (event, fields = {}) => {
      world.logs.push({ event, fields, info: true });
    },
  };
}

/** The plan request for 10 USDC to USDT, or `amount` of it. */
export function swapRequest(world: SwapWorld, value = '10') {
  return {
    intent: {
      type: 'swap' as const,
      from: 'USDC' as const,
      to: 'USDT' as const,
      amount: { value, unit: 'token' as const },
    },
    wallet: world.wallet.address,
    language: 'en' as const,
  };
}

/** The wallet's signature over `wire`, as the wallet would add it; other slots stay as they are. */
export async function signedBy(world: Pick<SwapWorld, 'wallet'>, wire: string): Promise<string> {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const signed = await partiallySignTransaction([world.wallet.keys], transaction);
  return getBase64EncodedWireTransaction(signed);
}

/** What a landed swap looks like on chain: the signed wire and its balances, by the message's keys. */
export async function landedOf(
  world: Pick<SwapWorld, 'wallet'>,
  signedWire: string,
  options: { readonly slot?: bigint; readonly failed?: boolean; readonly arrived?: bigint } = {},
): Promise<FinalizedTransaction> {
  const message = getCompiledTransactionMessageDecoder().decode(
    getTransactionDecoder().decode(getBase64Encoder().encode(signedWire)).messageBytes,
  );
  const keys: readonly Address[] = message.staticAccounts;
  const own = await walletAccounts(world.wallet.address, 'USDC', 'USDT');
  const gasless = keys[0] === GAS_SPONSOR;
  const failed = options.failed === true;
  const fee = BASE_FEE;
  const lamports = (key: Address, side: 'pre' | 'post'): bigint => {
    if (key === world.wallet.address) return side === 'post' && !gasless ? ONE_SOL - fee : ONE_SOL;
    if (key === GAS_SPONSOR) return side === 'post' && gasless ? ONE_SOL - fee : ONE_SOL;
    return key === own.source || key === own.destination ? TOKEN_ACCOUNT_RENT : 0n;
  };
  const arrived = failed ? 0n : (options.arrived ?? QUOTED);
  const tokens = (side: 'pre' | 'post') => [
    balance(
      keys.indexOf(own.source),
      'USDC',
      world,
      side === 'pre' || failed ? HELD_USDC : HELD_USDC - AMOUNT,
    ),
    balance(
      keys.indexOf(own.destination),
      'USDT',
      world,
      HELD_USDT + (side === 'pre' ? 0n : arrived),
    ),
  ];
  return {
    slot: options.slot ?? 400_999_000n,
    transaction: [signedWire, 'base64'],
    meta: {
      err: failed ? { InstructionError: [0, 'Custom'] } : null,
      fee,
      preBalances: keys.map((key) => lamports(key, 'pre')),
      postBalances: keys.map((key) => lamports(key, 'post')),
      preTokenBalances: tokens('pre'),
      postTokenBalances: tokens('post'),
    },
  };
}

/** The wire as it landed: the gas sponsor's slot (the first) filled, as Jupiter's sponsor signs it. */
export function sponsorSigned(wire: string): { readonly wire: string; readonly id: string } {
  const bytes = Uint8Array.from(getBase64Encoder().encode(wire));
  bytes.fill(7, 1, 65);
  return {
    wire: Buffer.from(bytes).toString('base64'),
    id: getBase58Decoder().decode(bytes.subarray(1, 65)),
  };
}

/** A made-up transaction ID for the nth stranger's transfer: 64 bytes in base58, nobody's. */
export function strangerId(n: number): string {
  const bytes = new Uint8Array(64).fill(200);
  bytes[0] = n % 256;
  bytes[1] = Math.floor(n / 256) % 256;
  return getBase58Decoder().decode(bytes);
}

/**
 * `count` transfers from strangers into the wallet, finalized and listed
 * (newest first, after whatever the listing holds): transactions that touch
 * the wallet and carry no signature of its. `wire` is any transaction
 * without the wallet's signature.
 */
export async function strangersInto(
  world: Pick<SwapWorld, 'wallet' | 'chain'>,
  wire: string,
  count: number,
  at: {
    readonly slot: bigint;
    readonly blockTime: bigint | null;
    readonly from?: number;
    /** Stored as a node's raw answer with this `version` ("legacy", 0n, 1n, or an unknown one). */
    readonly version?: unknown;
  },
): Promise<void> {
  for (let n = 0; n < count; n += 1) {
    const id = strangerId((at.from ?? 0) + n);
    const landed = await landedOf(world, wire, { slot: at.slot });
    if (at.version === undefined) world.chain.transactions.set(id, landed);
    else world.chain.answers.set(id, { ...landed, version: at.version });
    world.chain.listing.push({ signature: id, slot: at.slot, err: null, blockTime: at.blockTime });
  }
}

function balance(
  index: number,
  token: 'USDC' | 'USDT',
  world: Pick<SwapWorld, 'wallet'>,
  amount: bigint,
) {
  return {
    accountIndex: BigInt(index),
    mint: TOKENS[token].mint as Address,
    owner: world.wallet.address,
    uiTokenAmount: { amount: amount.toString() },
  };
}
