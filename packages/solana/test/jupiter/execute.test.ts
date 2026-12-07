import { describe, expect, it } from 'vitest';
import { createJupiterClient, type JupiterClient } from '../../src/jupiter/client';
import { JupiterError, parseShape } from '../../src/jupiter/errors';
import { describeOutcome } from '../../src/jupiter/execute-outcome';
import type { ClaimExecution } from '../../src/jupiter/execute-request';
import { summarizeOrder, type Order } from '../../src/jupiter/order-facts';
import { OrderResponse } from '../../src/jupiter/order-schema';
import {
  EXECUTE_BAD_REQUEST,
  GASLESS_ORDER,
  LANDED_SIGNATURE_BYTE,
  MARKET_MAKER_ORDER,
  RATE_LIMITED,
  ROUTING_FEE_ORDER,
  SOL_TO_USDC,
  TAKER,
  USDC_TO_SOL,
  executeFailed,
  executeServerError,
  executeSuccess,
} from './fixtures';
import {
  ManualClock,
  fakeTransport,
  flush,
  placeholderAddress,
  signAs,
  signatureOf,
  wireTransaction,
  type Answer,
} from './helpers';

const API_KEY = 'test-key-0000-not-real';
/** wireTransaction's placeholder blockhash: 32 bytes of 7. */
const BLOCKHASH = placeholderAddress(7);

/** Shared storage as the app's database would be: one atomic set of claimed request IDs. */
function claimStore(): { claim: ClaimExecution; claimed: Set<string>; calls: string[] } {
  const claimed = new Set<string>();
  const calls: string[] = [];
  const claim: ClaimExecution = (requestId) => {
    calls.push(requestId);
    if (claimed.has(requestId)) return Promise.resolve('already_claimed');
    claimed.add(requestId);
    return Promise.resolve('claimed');
  };
  return { claim, claimed, calls };
}

function orderFrom(fixture: unknown, clock: ManualClock, request = SOL_TO_USDC): Order {
  return summarizeOrder(parseShape(OrderResponse, fixture), request, clock.now());
}

function clientWith(answers: (Answer | 'hang' | 'network')[], clock: ManualClock) {
  const { transport, calls } = fakeTransport(answers);
  return { client: createJupiterClient({ transport, apiKey: API_KEY, clock }), calls };
}

/** An order the taker pays for, signed by the taker: its ID is the taker's signature. */
function setup(
  answers: (Answer | 'hang' | 'network')[],
  fixture: unknown = ROUTING_FEE_ORDER,
  request = SOL_TO_USDC,
) {
  const clock = new ManualClock();
  const { client, calls } = clientWith(answers, clock);
  const order = orderFrom(fixture, clock, request);
  const signedTransaction = signAs(order.transaction, TAKER);
  const store = claimStore();
  const run = (on: JupiterClient = client) =>
    on.execute({ order, signedTransaction, claim: store.claim });
  return {
    client,
    calls,
    clock,
    order,
    signedTransaction,
    store,
    run,
    takerSignature: signatureOf(),
  };
}

async function rejection(promise: Promise<unknown>): Promise<JupiterError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof JupiterError) return error;
    throw error;
  }
  throw new Error('expected a JupiterError');
}

describe('execute: the request', () => {
  it('posts only the signed transaction and the request ID, with the key in a header', async () => {
    const { calls, order, signedTransaction, run } = setup([executeSuccess(signatureOf())]);
    await run();
    expect(calls[0]?.url).toBe('https://api.jup.ag/swap/v2/execute');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.headers['x-api-key']).toBe(API_KEY);
    expect(JSON.parse(calls[0]?.init.body ?? '')).toEqual({
      signedTransaction,
      requestId: order.facts.requestId,
    });
  });

  it('refuses a transaction that is not the order, before claiming or sending', async () => {
    const { client, calls, order, store } = setup([]);
    const other = signAs(wireTransaction([{ address: TAKER, signed: false }], 8), TAKER);
    const error = await rejection(
      client.execute({ order, signedTransaction: other, claim: store.claim }),
    );
    expect(error.code).toBe('transaction_mismatch');
    expect(store.calls).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("finds the taker's slot by its account key, not by assuming the first slot", async () => {
    const { client, calls, order, store } = setup([], GASLESS_ORDER, USDC_TO_SOL);
    // The sponsor's slot (0) is filled instead of the taker's (1): still unsigned by the taker.
    const wrongSlot = signAs(order.transaction, GASLESS_ORDER.signatureFeePayer);
    const error = await rejection(
      client.execute({ order, signedTransaction: wrongSlot, claim: store.claim }),
    );
    expect(error.code).toBe('not_signed');
    expect(calls).toHaveLength(0);
  });
});

describe('execute: one swap can never be sent twice', () => {
  it('two server instances sharing one claim store cannot both post', async () => {
    const clock = new ManualClock();
    const first = clientWith(['hang'], clock);
    const second = clientWith([executeSuccess(signatureOf())], clock);
    const order = orderFrom(ROUTING_FEE_ORDER, clock);
    const signedTransaction = signAs(order.transaction, TAKER);
    const store = claimStore();
    void first.client.execute({ order, signedTransaction, claim: store.claim });
    await flush();
    const outcome = await second.client.execute({ order, signedTransaction, claim: store.claim });
    expect(outcome).toMatchObject({ kind: 'unknown', reason: 'already_claimed', code: null });
    expect(first.calls).toHaveLength(1);
    expect(second.calls).toHaveLength(0);
  });

  it('sends nothing when the shared claim throws, or answers something else', async () => {
    const { client, calls, order, signedTransaction } = setup([executeSuccess(signatureOf())]);
    const failing: ClaimExecution = () => Promise.reject(new Error('database down'));
    const error = await rejection(client.execute({ order, signedTransaction, claim: failing }));
    expect(error.code).toBe('claim_failed');
    expect(error.message).not.toContain('database');
    const odd = (() => Promise.resolve('yes')) as unknown as ClaimExecution;
    expect((await rejection(client.execute({ order, signedTransaction, claim: odd }))).code).toBe(
      'claim_failed',
    );
    expect(calls).toHaveLength(0);
  });

  it('keeps an in-memory guard as a second line, even when the shared claim says yes', async () => {
    const { client, calls, order, signedTransaction } = setup([executeFailed(-1000)]);
    const careless: ClaimExecution = () => Promise.resolve('claimed');
    await client.execute({ order, signedTransaction, claim: careless });
    const again = await client.execute({ order, signedTransaction, claim: careless });
    expect(again).toMatchObject({ kind: 'unknown', reason: 'already_claimed' });
    expect(calls).toHaveLength(1);
  });

  it('sends nothing when the shared claim never answers, once its timeout passes', async () => {
    const { client, calls, order, signedTransaction, clock } = setup([
      executeSuccess(signatureOf()),
    ]);
    const silent: ClaimExecution = () => new Promise(() => undefined);
    const pending = rejection(client.execute({ order, signedTransaction, claim: silent }));
    await flush();
    clock.advance(4999);
    await flush();
    expect(clock.pendingTimers).toBe(1);
    clock.advance(1);
    const error = await pending;
    expect(error.code).toBe('claim_failed');
    expect(error.message).toBe('jupiter claim_failed: no answer in time');
    expect(calls).toHaveLength(0);
  });

  it('does not resend after a 429: the claim stays taken', async () => {
    const { calls, run } = setup([RATE_LIMITED, executeSuccess(signatureOf())]);
    expect(await run()).toMatchObject({ kind: 'unknown', reason: 'rate_limited' });
    expect(await run()).toMatchObject({ kind: 'unknown', reason: 'already_claimed' });
    expect(calls).toHaveLength(1);
  });
});

describe('execute: outcomes', () => {
  it('landed: the signature, slot and amounts as bigints', async () => {
    const { run, takerSignature } = setup([executeSuccess(signatureOf())]);
    expect(await run()).toEqual({
      kind: 'landed',
      signature: takerSignature,
      slot: 391_204_118n,
      amounts: {
        totalInputAmount: 1_000_000_000n,
        totalOutputAmount: 73_181_430n,
        inputAmountResult: 999_800_000n,
        outputAmountResult: 73_181_430n,
      },
    });
  });

  it('unknown, not landed, when Success names another transaction than the taker paid for', async () => {
    const { run } = setup([executeSuccess(signatureOf(LANDED_SIGNATURE_BYTE))]);
    expect(await run()).toMatchObject({ kind: 'unknown', reason: 'inconsistent' });
  });

  it('failed, final, only for -1005: expired before it landed', async () => {
    const { run, order } = setup([executeFailed(-1005)]);
    // It carries what the caller needs to confirm the expiry itself before re-quoting.
    expect(await run()).toMatchObject({
      kind: 'failed',
      reason: 'expired',
      code: -1005,
      lookup: {
        requestId: order.facts.requestId,
        recentBlockhash: BLOCKHASH,
        lastValidBlockHeight: 389_122_417n,
      },
    });
  });

  it('unknown for -1 "order not found", which can mean the order was already used', async () => {
    const { run } = setup([executeFailed(-1)]);
    expect(await run()).toMatchObject({ kind: 'unknown', reason: 'order_not_found', code: -1 });
  });

  it('unknown for every other documented code, an unlisted one and an unreadable body', async () => {
    const cases: [Answer, string][] = [
      [executeFailed(-1000), 'failed_to_land'],
      [executeFailed(-2000), 'failed_to_land'],
      [executeFailed(-1001), 'unknown_error'],
      [executeFailed(-2001), 'unknown_error'],
      [executeFailed(-1002), 'invalid_transaction'],
      [executeFailed(-2002), 'invalid_transaction'],
      [EXECUTE_BAD_REQUEST, 'invalid_transaction'],
      [executeFailed(-3), 'invalid_transaction'],
      [executeFailed(-1003), 'not_fully_signed'],
      [executeFailed(-1004), 'invalid_block_height'],
      [executeFailed(-2003), 'quote_expired'],
      [executeFailed(-2004), 'rejected_by_market_maker'],
      [executeFailed(-4242), 'unrecognised_code'],
      [{ status: 200, body: { status: 'Failed', code: -1005, signature: null } }, 'expired'],
      [{ status: 200, text: 'not json' }, 'unreadable'],
      [{ status: 502, text: 'Bad gateway' }, 'server_error'],
    ];
    for (const [answer, reason] of cases) {
      const outcome = await setup([answer]).run();
      if (reason === 'expired') expect(outcome.kind).toBe('failed');
      else expect(outcome).toMatchObject({ kind: 'unknown', reason });
    }
  });

  it('unknown after a 500, keeping the signature Jupiter returned for the lookup', async () => {
    const returned = signatureOf(LANDED_SIGNATURE_BYTE);
    const { run } = setup([executeServerError(returned)], GASLESS_ORDER, USDC_TO_SOL);
    expect(await run()).toMatchObject({
      kind: 'unknown',
      reason: 'server_error',
      lookup: { transactionId: returned, takerSignature: signatureOf(), taker: TAKER },
    });
  });

  it('looks up the taker-paid transaction by its own ID, whatever a 500 returned', async () => {
    const { run, takerSignature } = setup([executeServerError(signatureOf(LANDED_SIGNATURE_BYTE))]);
    expect(await run()).toMatchObject({
      kind: 'unknown',
      lookup: { transactionId: takerSignature },
    });
  });

  it('unknown for 429, 401 and 403: the docs do not say /execute never saw them', async () => {
    const cases: [Answer, string][] = [
      [RATE_LIMITED, 'rate_limited'],
      [{ status: 401, body: {} }, 'unauthorized'],
      [{ status: 403, body: {} }, 'unauthorized'],
    ];
    for (const [answer, reason] of cases) {
      const outcome = await setup([answer]).run();
      expect(outcome).toMatchObject({
        kind: 'unknown',
        reason,
        lookup: { recentBlockhash: BLOCKHASH },
      });
    }
  });
});

describe('execute: no answer at all', () => {
  it('unknown after the 60-second timeout, with what the lookup needs', async () => {
    const { order, clock, run, takerSignature } = setup(['hang']);
    const pending = run();
    await flush();
    clock.advance(59_999);
    await flush();
    clock.advance(1);
    expect(await pending).toEqual({
      kind: 'unknown',
      reason: 'timeout',
      code: null,
      lookup: {
        requestId: order.facts.requestId,
        taker: TAKER,
        takerSignature,
        transactionId: takerSignature,
        recentBlockhash: BLOCKHASH,
        lastValidBlockHeight: 389_122_417n,
        expiresAtMs: null,
      },
    });
  });

  it('unknown after a network failure, never thrown', async () => {
    expect(await setup(['network']).run()).toMatchObject({ kind: 'unknown', reason: 'network' });
  });

  it('has no transaction ID to look up when someone else pays the fee', async () => {
    const { clock, run } = setup(['hang'], MARKET_MAKER_ORDER);
    const pending = run();
    await flush();
    clock.advance(60_000);
    expect(await pending).toMatchObject({
      kind: 'unknown',
      lookup: {
        transactionId: null,
        recentBlockhash: BLOCKHASH,
        expiresAtMs: clock.now() - 25_000,
      },
    });
  });
});

describe('describeOutcome', () => {
  it('gives fixed words and documented codes only, never a signature or address', async () => {
    const landed = await setup([executeSuccess(signatureOf())]).run();
    const unknown = await setup([executeFailed(-1000)]).run();
    const odd = await setup([executeFailed(-4242)]).run();
    expect(describeOutcome(landed)).toBe('landed');
    expect(describeOutcome(unknown)).toBe('unknown failed_to_land (-1000)');
    expect(describeOutcome(odd)).toBe('unknown unrecognised_code');
    for (const text of [describeOutcome(landed), describeOutcome(unknown)]) {
      expect(text).not.toContain(signatureOf());
      expect(text).not.toContain(TAKER);
    }
  });
});
