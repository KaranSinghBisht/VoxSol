import { TOKENS } from '@voxsol/intents/tokens';
import {
  createJupiterClient,
  type Clock,
  type RateLimiter,
  type Transport,
  type TransportResponse,
} from '@voxsol/solana/jupiter';
import type { SwapJupiter } from '../server/deps';
import { AMOUNT, GAS_SPONSOR, MINIMUM, QUOTED } from './swap-fixtures';

/**
 * Jupiter's real client (@voxsol/solana/jupiter) over a fake transport: an
 * /order answer in the documented shape around a transaction the test
 * built, and an /execute answer the test chooses. Nothing leaves the test.
 */

export interface OrderShape {
  readonly wallet: string;
  readonly wire: string;
  readonly payer?: 'wallet' | 'jupiter';
  readonly router?: 'metis' | 'jupiterz' | 'dflow' | 'okx';
  readonly feeBps?: number;
  readonly referral?: boolean;
  readonly minimum?: bigint;
  readonly quoted?: bigint;
  readonly lastValidBlockHeight?: bigint;
}

export function orderBody(shape: OrderShape, requestId: string): Record<string, unknown> {
  const payer = shape.payer === 'jupiter' ? GAS_SPONSOR : shape.wallet;
  const fee = shape.feeBps ?? 0;
  return {
    mode: 'ultra',
    inputMint: TOKENS.USDC.mint,
    outputMint: TOKENS.USDT.mint,
    inAmount: AMOUNT.toString(),
    outAmount: (shape.quoted ?? QUOTED).toString(),
    otherAmountThreshold: (shape.minimum ?? MINIMUM).toString(),
    swapMode: 'ExactIn',
    slippageBps: 10,
    routePlan: [{ swapInfo: { label: 'Test Pool' } }],
    feeMint: TOKENS.USDC.mint,
    feeBps: fee,
    platformFee: { amount: fee === 0 ? '0' : '20000', feeBps: fee, feeMint: TOKENS.USDC.mint },
    ...(shape.referral === true ? { referralAccount: GAS_SPONSOR } : {}),
    signatureFeeLamports: 5000,
    signatureFeePayer: payer,
    prioritizationFeeLamports: 0,
    prioritizationFeePayer: payer,
    rentFeeLamports: 0,
    rentFeePayer: payer,
    router: shape.router ?? 'metis',
    transactionVersion: 0,
    transaction: shape.wire,
    lastValidBlockHeight: (shape.lastValidBlockHeight ?? 1_000_150n).toString(),
    gasless: shape.payer === 'jupiter',
    requestId,
    taker: shape.wallet,
  };
}

export interface ExecuteAnswer {
  readonly status: number;
  readonly body: unknown;
}

export interface FakeJupiter {
  readonly client: SwapJupiter;
  /** The next /order answers, in turn; the last one repeats. */
  orders: OrderShape[];
  /** /order answers with this HTTP status instead, when set. */
  orderStatus: number | null;
  /** What /execute answers; 'network' drops the connection, so no answer comes back. */
  execute: ExecuteAnswer | 'network';
  readonly executed: { readonly signedTransaction: string; readonly requestId: string }[];
  readonly requestIds: string[];
}

function response(status: number, body: unknown): TransportResponse {
  return {
    status,
    headers: { get: () => null },
    text: () => Promise.resolve(JSON.stringify(body)),
  };
}

/** No wait ever ends on its own here: only an abort ends one, so no timeout fires in a test. */
const testClock: Clock = {
  now: () => Date.parse('2026-12-07T10:00:00.000Z'),
  sleep: (_ms, signal) =>
    new Promise<void>((resolve) => {
      if (signal?.aborted === true) resolve();
      signal?.addEventListener('abort', () => {
        resolve();
      });
    }),
};

/** A limiter that never waits: the free plan's spacing is the client's own tests' concern. */
const OPEN: RateLimiter = { acquire: () => Promise.resolve(), pauseUntil: () => undefined };

export function fakeJupiter(first: OrderShape): FakeJupiter {
  const fake: FakeJupiter = {
    orders: [first],
    orderStatus: null,
    execute: { status: 200, body: { status: 'Success', code: 0, signature: null, slot: '1' } },
    executed: [],
    requestIds: [],
    client: undefined as unknown as SwapJupiter,
  };
  const transport: Transport = (url, init) => {
    if (url.includes('/order?')) {
      if (fake.orderStatus !== null) return Promise.resolve(response(fake.orderStatus, {}));
      const shape = fake.orders.length > 1 ? fake.orders.shift() : fake.orders[0];
      const requestId = `req-${String(fake.requestIds.length + 1)}`;
      fake.requestIds.push(requestId);
      return Promise.resolve(response(200, orderBody(shape ?? first, requestId)));
    }
    const body = JSON.parse(init.body ?? '{}') as { signedTransaction: string; requestId: string };
    fake.executed.push(body);
    if (fake.execute === 'network') return Promise.reject(new Error('socket hang up'));
    return Promise.resolve(response(fake.execute.status, fake.execute.body));
  };
  Object.assign(fake, {
    client: createJupiterClient({ transport, apiKey: 'test-key', clock: testClock, limiter: OPEN }),
  });
  return fake;
}
