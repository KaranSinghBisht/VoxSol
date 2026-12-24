import {
  getAddressEncoder,
  getBase58Encoder,
  getBase64Decoder,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  lamports,
  type Address,
  type Signature,
  type Transaction,
} from '@solana/kit';
import { findAllowanceTokenAccount, SWIG_PROGRAM_ADDRESS } from '@voxsol/allowance';
import { parseTokenAccount, type RawAccount } from '@voxsol/solana/observe';
import { FailedTransactionMetadata, type LiteSVM } from 'litesvm';
import { stringifyJsonWithBigInts } from '@/features/chain/json';
import {
  PRICE_EXPONENT,
  PYTH_RECEIVER_PROGRAM,
  PYTH_SOL_USD_ACCOUNT,
  SOL_USD_FEED_ID,
} from '@/features/chain/sol-usd-oracle';
import { GAS_SPONSOR } from '@/features/swap/test/swap-fixtures';
import { SWIG_DEPLOY_SLOT, SWIG_PROGRAM_DATA, UPGRADEABLE_LOADER } from '../constants';
import { liteHistory } from './lite-history';
import { accountAt, spendChainOf } from './spend-chain';

/** The one endpoint the browser may use: naming it here holds the tests to its rules. */
export const NODE_URL = 'https://solana-rpc.publicnode.com';
/** PublicNode refuses a read of more accounts than this. */
const PUBLIC_ACCOUNTS_PER_READ = 10;
/** What any other node allows, such as the server's own. */
const ACCOUNTS_PER_READ = 100;
/** How long a blockhash lives, in blocks. */
const BLOCKHASH_LIFE = 150n;
const NODE_BEHIND = -32016;
const PREFLIGHT_FAILED = -32002;

/** The price the feed gives SOL: $150, as the portfolio in browser-world.ts has it. */
export const SOL_USD = 15_000_000_000n;

type Params = readonly unknown[];
type Json = Readonly<Record<string, unknown>>;

/** The node's own refusal, as JSON-RPC states one. */
class Refusal extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: Json,
  ) {
    super(message);
  }
}

export interface LiteNode {
  /** Answers the app's RPC client (features/chain), as the endpoint would. */
  readonly fetch: typeof fetch;
  readonly svm: LiteSVM;
  /** The name of every method called, in order. */
  readonly calls: string[];
  /** Every signed transaction that passed the node's own preflight, in base64. */
  readonly sent: string[];
  /** Methods this node fails with a server error. */
  readonly failing: Set<string>;
  /** Accounts that are not what the test chain holds, such as Swig's own as mainnet has them. */
  readonly accounts: Map<Address, RawAccount | null>;
  /** Transactions taken but not run until `land`, as when the network is slow. */
  hold: boolean;
  /** Holds every answer back until it is released, as on a slow connection. Returns the release. */
  stall(): () => void;
  /** Runs between the preflight and the landing: whatever moves on the chain in between. */
  meanwhile: (() => void) | null;
  /** How far along a transaction that ran is said to be. */
  stage: 'confirmed' | 'finalized';
  /**
   * Decides whether a transaction lands or fails, for programs LiteSVM does
   * not have, such as Jupiter's. Nothing on the chain moves. Null runs it.
   */
  decide: ((wire: string) => boolean) | null;
  /** Runs the transactions held back. Nothing held back is a test that did not wait for one. */
  land(): void;
  /** Lets `slots` go by, and with them every blockhash given out so far. */
  pass(slots: bigint): void;
  /** Loses every transaction so far, as a node that keeps little history does after a while. */
  forget(): void;
  /** Answers simulations from the test, for programs LiteSVM does not have. Null asks the chain. */
  setCraft: ReturnType<typeof spendChainOf>['setCraft'];
}

function u32(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >> 24) & 0xff];
}

function u64(value: bigint): number[] {
  return Array.from({ length: 8 }, (_, index) => Number((value >> BigInt(8 * index)) & 0xffn));
}

/** Swig's program and program data, headers only, as mainnet has the build the app was checked with. */
export function swigOnMainnet(
  deployedAt: bigint = SWIG_DEPLOY_SLOT,
): readonly [Address, RawAccount][] {
  const loader = { lamports: 1_000_000n, programOwner: UPGRADEABLE_LOADER };
  const pointer = getAddressEncoder().encode(SWIG_PROGRAM_DATA);
  return [
    [
      SWIG_PROGRAM_ADDRESS,
      { ...loader, executable: true, data: Uint8Array.from([...u32(2), ...pointer]) },
    ],
    [
      SWIG_PROGRAM_DATA,
      { ...loader, executable: false, data: Uint8Array.from([...u32(3), ...u64(deployedAt)]) },
    ],
  ];
}

/** Sets the chain's own clock, which LiteSVM starts in 1970. */
export function setChainTime(svm: LiteSVM, unixSeconds: bigint): void {
  const clock = svm.getClock();
  clock.unixTimestamp = unixSeconds;
  svm.setClock(clock);
}

/** Pyth's SOL/USD feed, posted at this slot, ten seconds ago by the chain's clock. */
export function postSolPrice(svm: LiteSVM, price: bigint = SOL_USD, conf = 15_000_000n): void {
  const data = new Uint8Array(134);
  const view = new DataView(data.buffer);
  data.set(getBase64Encoder().encode('IvEjY51+9M0='), 0);
  data.set(getBase58Encoder().encode(PYTH_SOL_USD_ACCOUNT), 8);
  data[40] = 1;
  data.set(Buffer.from(SOL_USD_FEED_ID, 'hex'), 41);
  view.setBigInt64(73, price, true);
  view.setBigUint64(81, conf, true);
  view.setInt32(89, PRICE_EXPONENT, true);
  view.setBigInt64(93, svm.getClock().unixTimestamp - 10n, true);
  view.setBigUint64(125, svm.getClock().slot, true);
  svm.setAccount({
    address: PYTH_SOL_USD_ACCOUNT as Address,
    data,
    executable: false,
    lamports: lamports(2_000_000n),
    programAddress: PYTH_RECEIVER_PROGRAM as Address,
    space: BigInt(data.length),
  });
}

function accountJson(raw: RawAccount | null, slice?: { offset: number; length: number }) {
  if (raw === null) return null;
  const data =
    slice === undefined ? raw.data : raw.data.subarray(slice.offset, slice.offset + slice.length);
  return {
    data: [getBase64Decoder().decode(data), 'base64'],
    executable: raw.executable,
    lamports: raw.lamports,
    owner: raw.programOwner,
    space: raw.data.length,
  };
}

/** The config a method was called with, wherever it stands among the parameters. */
function configOf(params: Params, at: number): Json {
  const config = params[at];
  return typeof config === 'object' && config !== null ? (config as Json) : {};
}

function reader(node: LiteNode) {
  return (at: Address) => {
    const known = node.accounts.get(at);
    return known === undefined ? accountAt(node.svm, at) : known;
  };
}

/** A wallet's one account for a token, spelled out as `jsonParsed` does. */
async function tokenAccounts(svm: LiteSVM, owner: Address, mint: Address) {
  const account = accountAt(svm, await findAllowanceTokenAccount(owner, mint));
  const held = account === null ? null : parseTokenAccount(account);
  if (held === null) return [];
  const info = { mint, owner, tokenAmount: { amount: held.amount.toString() } };
  return [{ account: { data: { parsed: { info } } } }];
}

function readMethods(node: LiteNode) {
  const slot = () => node.svm.getClock().slot;
  const read = reader(node);
  const inTime = (config: Json) => {
    const least = config.minContextSlot;
    if (typeof least === 'number' && slot() < BigInt(least)) {
      throw new Refusal(NODE_BEHIND, 'Minimum context slot has not been reached');
    }
  };
  return {
    getMultipleAccounts: (params: Params, most: number) => {
      const addresses = params[0] as readonly Address[];
      inTime(configOf(params, 1));
      if (addresses.length > most) throw new Error('too many accounts');
      return { context: { slot: slot() }, value: addresses.map((at) => accountJson(read(at))) };
    },
    getAccountInfo: (params: Params) => {
      const config = configOf(params, 1);
      inTime(config);
      const slice = config.dataSlice as { offset: number; length: number } | undefined;
      return { context: { slot: slot() }, value: accountJson(read(params[0] as Address), slice) };
    },
    getBalance: (params: Params) => ({
      context: { slot: slot() },
      value: read(params[0] as Address)?.lamports ?? 0n,
    }),
    getTokenAccountsByOwner: async (params: Params) => ({
      context: { slot: slot() },
      value: await tokenAccounts(
        node.svm,
        params[0] as Address,
        (params[1] as { mint: Address }).mint,
      ),
    }),
    getMinimumBalanceForRentExemption: (params: Params) =>
      node.svm.minimumBalanceForRentExemption(BigInt(params[0] as number)),
    getLatestBlockhash: (params: Params) => {
      inTime(configOf(params, 0));
      const blockhash = node.svm.latestBlockhash();
      return {
        context: { slot: slot() },
        value: { blockhash, lastValidBlockHeight: slot() + BLOCKHASH_LIFE },
      };
    },
    getEpochInfo: () => ({ absoluteSlot: slot(), blockHeight: slot() }),
    getRecentPerformanceSamples: (params: Params) =>
      Array.from({ length: params[0] as number }, (_, index) => ({
        slot: slot() - BigInt(index) * 280n,
        numSlots: 280,
        samplePeriodSecs: 60,
        numTransactions: 1,
      })),
  };
}

/** Whether a transaction that ran failed, or null when it has not run. */
function failedOf(node: LiteNode, decided: ReadonlyMap<string, boolean>, signature: string) {
  const landed = decided.get(signature);
  if (landed !== undefined) return !landed;
  const found = node.svm.getTransaction(signature as Signature);
  return found === null ? null : found instanceof FailedTransactionMetadata;
}

/** A transaction's status: unknown until it has run, then what the chain made of it. */
function statusOf(node: LiteNode, decided: ReadonlyMap<string, boolean>, signature: string) {
  const failed = failedOf(node, decided, signature);
  if (failed === null) return null;
  return {
    slot: node.svm.getClock().slot,
    err: failed ? { InstructionError: [0, 'Custom'] } : null,
    confirmationStatus: node.stage,
  };
}

async function simulated(node: LiteNode, spend: ReturnType<typeof spendChainOf>, params: Params) {
  const config = configOf(params, 1);
  const { addresses } = config.accounts as { addresses: readonly Address[] };
  const ran = await spend.simulate(
    params[0] as string,
    addresses,
    BigInt(Number(config.minContextSlot)),
  );
  if (ran === null) throw new Refusal(NODE_BEHIND, 'Minimum context slot has not been reached');
  const { answer } = ran;
  return {
    context: { slot: ran.slot },
    value: {
      err: answer.failed ? { InstructionError: [0, { Custom: 1 }] } : null,
      accounts: answer.accounts?.map((raw) => accountJson(raw)) ?? null,
      fee: answer.fee,
      preBalances: answer.preBalances,
      preTokenBalances:
        answer.preTokenBalances?.map((held) => ({
          accountIndex: held.accountIndex,
          uiTokenAmount: { amount: held.amount.toString() },
        })) ?? null,
      loadedAddresses: answer.loadedAddresses,
    },
  };
}

const decode = (wire: string) => getTransactionDecoder().decode(getBase64Encoder().encode(wire));

/** A transaction's ID, as an explorer names it: its first signature. */
export const idOf = (wire: string) => getSignatureFromTransaction(decode(wire));

function sender(node: LiteNode) {
  const waiting: string[] = [];
  const decided = new Map<string, boolean>();
  const forgotten = new Set<string>();
  const history = liteHistory(node.svm);
  /** Whether the chain takes it: as a rehearsal, or for good. */
  const works = (transaction: Transaction, how: 'simulateTransaction' | 'sendTransaction') => {
    // Only Jupiter can sign for its sponsor. Its stand-in has checked the person's own signature.
    node.svm.withSigverify(!(GAS_SPONSOR in transaction.signatures));
    const ran = node.svm[how](transaction);
    node.svm.withSigverify(true);
    return !(ran instanceof FailedTransactionMetadata);
  };
  const run = (wire: string) => {
    const transaction = decode(wire);
    history.around(transaction, () => {
      if (node.decide === null) return works(transaction, 'sendTransaction');
      const landed = node.decide(wire);
      decided.set(getSignatureFromTransaction(transaction), landed);
      return landed;
    });
    // The chain moves on, so the same payment made again is another transaction.
    node.svm.expireBlockhash();
    node.svm.warpToSlot(node.svm.getClock().slot + 1n);
  };
  return {
    history,
    status: (signature: string) =>
      forgotten.has(signature) ? null : statusOf(node, decided, signature),
    forget: () => {
      for (const wire of node.sent) forgotten.add(getSignatureFromTransaction(decode(wire)));
      history.forget();
    },
    land: () => {
      if (waiting.length === 0) throw new Error('No transaction has reached the node yet.');
      for (const wire of waiting.splice(0)) run(wire);
    },
    send: (wire: string) => {
      const transaction = decode(wire);
      if (node.decide === null && !works(transaction, 'simulateTransaction')) {
        const err = { InstructionError: [0, 'Custom'] };
        throw new Refusal(PREFLIGHT_FAILED, 'Transaction simulation failed', { err });
      }
      node.sent.push(wire);
      node.meanwhile?.();
      if (node.hold) waiting.push(wire);
      else run(wire);
      return getSignatureFromTransaction(transaction);
    },
  };
}

/** How many questions the test's nodes are answering. One that stalls on purpose is not. */
let answering = 0;
export const nodesBusy = (): boolean => answering > 0;

interface Call {
  readonly id: number;
  readonly method: string;
  readonly params: Params;
}

/**
 * For tests: a Solana node. The app's own RPC client asks it over `fetch`,
 * and behind it a LiteSVM runs the real Swig program, so what a screen reads,
 * simulates and sends is what it would on mainnet, short of the network.
 */
export function liteNode(svm: LiteSVM): LiteNode {
  svm.withTransactionHistory(100n);
  const spend = spendChainOf(svm);
  let stalled: Promise<void> = Promise.resolve();
  const node: LiteNode = {
    svm,
    calls: [],
    sent: [],
    failing: new Set(),
    accounts: new Map(swigOnMainnet()),
    hold: false,
    meanwhile: null,
    stage: 'finalized',
    decide: null,
    setCraft: (craft) => {
      spend.setCraft(craft);
    },
    land: () => {
      sending.land();
    },
    pass: (slots) => {
      svm.warpToSlot(svm.getClock().slot + slots);
      svm.expireBlockhash();
    },
    forget: () => {
      sending.forget();
    },
    stall: () => {
      let release: () => void = () => undefined;
      stalled = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    fetch: async (url, init) => {
      await stalled;
      answering += 1;
      try {
        return await reply(url, JSON.parse(init?.body as string) as Call);
      } finally {
        answering -= 1;
      }
    },
  };
  const sending = sender(node);
  const methods: Readonly<Record<string, (params: Params, most: number) => unknown>> = {
    ...readMethods(node),
    simulateTransaction: (params) => simulated(node, spend, params),
    sendTransaction: (params) => sending.send(params[0] as string),
    getTransaction: (params) =>
      sending.history.getTransaction(params[0] as string, configOf(params, 1)),
    getSignaturesForAddress: (params) =>
      sending.history.getSignaturesForAddress(params[0] as string, configOf(params, 1)),
    getSignatureStatuses: (params) => ({
      context: { slot: svm.getClock().slot },
      value: (params[0] as readonly string[]).map((signature) => sending.status(signature)),
    }),
  };
  const reply = async (url: unknown, call: Call): Promise<Response> => {
    node.calls.push(call.method);
    if (node.failing.has(call.method)) return new Response('broker: node error', { status: 500 });
    const said = await answer(
      call,
      url === NODE_URL ? PUBLIC_ACCOUNTS_PER_READ : ACCOUNTS_PER_READ,
    );
    return new Response(stringifyJsonWithBigInts({ jsonrpc: '2.0', id: call.id, ...said }));
  };
  const answer = async (call: Call, most: number): Promise<Json> => {
    const method = methods[call.method];
    if (method === undefined) throw new Error(`The test node has no ${call.method}.`);
    try {
      return { result: await method(call.params, most) };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      const { code, message, data } = error;
      return { error: { code, message, ...(data === undefined ? {} : { data }) } };
    }
  };
  return node;
}
