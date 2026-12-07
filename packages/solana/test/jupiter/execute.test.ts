import { describe, expect, it } from 'vitest';
import { createJupiterClient } from '../../src/jupiter/client';
import { JupiterError, parseShape } from '../../src/jupiter/errors';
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
  executeFailed,
  executeServerError,
  executeSuccess,
} from './fixtures';
import {
  ManualClock,
  fakeTransport,
  flush,
  signAs,
  signatureOf,
  wireTransaction,
  type Answer,
} from './helpers';

const API_KEY = 'test-key-0000-not-real';

function orderFrom(fixture: unknown, clock: ManualClock): Order {
  return summarizeOrder(parseShape(OrderResponse, fixture), SOL_TO_USDC, clock.now());
}

/** An order the taker pays for, signed by the taker: its ID is the taker's signature. */
function setup(answers: (Answer | 'hang' | 'network')[], fixture: unknown = ROUTING_FEE_ORDER) {
  const clock = new ManualClock();
  const { transport, calls } = fakeTransport(answers);
  const client = createJupiterClient({ transport, apiKey: API_KEY, clock });
  const order = orderFrom(fixture, clock);
  const signedTransaction = signAs(order.transaction, TAKER);
  return { client, calls, clock, order, signedTransaction, takerSignature: signatureOf() };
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
    const { client, calls, order, signedTransaction, takerSignature } = setup([
      executeSuccess(signatureOf()),
    ]);
    await client.execute({ order, signedTransaction });
    expect(calls[0]?.url).toBe('https://api.jup.ag/swap/v2/execute');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.headers['x-api-key']).toBe(API_KEY);
    expect(JSON.parse(calls[0]?.init.body ?? '')).toEqual({
      signedTransaction,
      requestId: order.facts.requestId,
    });
    expect(takerSignature).not.toBe('');
  });

  it('refuses a transaction that is not the order, before sending', async () => {
    const { client, calls, order } = setup([]);
    const other = signAs(wireTransaction([{ address: TAKER, signed: false }], 8), TAKER);
    const error = await rejection(client.execute({ order, signedTransaction: other }));
    expect(error.code).toBe('transaction_mismatch');
    expect(calls).toHaveLength(0);
  });

  it('refuses a transaction the taker has not signed, before sending', async () => {
    const { client, calls, order } = setup([]);
    const error = await rejection(client.execute({ order, signedTransaction: order.transaction }));
    expect(error.code).toBe('not_signed');
    expect(calls).toHaveLength(0);
  });
});

describe('execute: never twice', () => {
  it('refuses a second call for the same order, whatever the first one returned', async () => {
    const { client, calls, order, signedTransaction } = setup([executeFailed(-1000)]);
    const first = await client.execute({ order, signedTransaction });
    expect(first.kind).toBe('unknown');
    const error = await rejection(client.execute({ order, signedTransaction }));
    expect(error.code).toBe('already_submitted');
    expect(calls).toHaveLength(1);
  });

  it('refuses a second call made while the first is still waiting', async () => {
    const { client, calls, order, signedTransaction } = setup(['hang']);
    const first = client.execute({ order, signedTransaction });
    await flush();
    const error = await rejection(client.execute({ order, signedTransaction }));
    expect(error.code).toBe('already_submitted');
    expect(calls).toHaveLength(1);
    void first;
  });

  it('allows the same signed bytes again only when the gateway refused them unsent', async () => {
    const { client, calls, order, signedTransaction, clock } = setup([
      RATE_LIMITED,
      executeSuccess(signatureOf()),
    ]);
    const first = await client.execute({ order, signedTransaction });
    expect(first).toEqual({
      kind: 'not_sent',
      reason: 'rate_limited',
      retryAtMs: clock.now() + 2000,
    });
    const second = await client.execute({ order, signedTransaction });
    expect(second.kind).toBe('landed');
    expect(calls).toHaveLength(2);
  });
});

describe('execute: outcomes', () => {
  it('landed: the signature, slot and amounts as bigints', async () => {
    const { client, order, signedTransaction, takerSignature } = setup([
      executeSuccess(signatureOf()),
    ]);
    expect(await client.execute({ order, signedTransaction })).toEqual({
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
    const { client, order, signedTransaction } = setup([
      executeSuccess(signatureOf(LANDED_SIGNATURE_BYTE)),
    ]);
    const outcome = await client.execute({ order, signedTransaction });
    expect(outcome.kind).toBe('unknown');
    expect(outcome.kind === 'unknown' && outcome.reason).toBe('inconsistent');
  });

  it('failed, final: expired, rejected by the market maker, order not found, invalid', async () => {
    const cases: [Answer, string][] = [
      [executeFailed(-1005), 'expired'],
      [executeFailed(-2003), 'expired'],
      [executeFailed(-2004), 'rejected_by_market_maker'],
      [executeFailed(-1), 'order_not_found'],
      [executeFailed(-1003), 'not_fully_signed'],
      [EXECUTE_BAD_REQUEST, 'invalid_transaction'],
    ];
    for (const [answer, reason] of cases) {
      const { client, order, signedTransaction } = setup([answer]);
      const outcome = await client.execute({ order, signedTransaction });
      expect(outcome).toMatchObject({ kind: 'failed', reason });
    }
  });

  it('unknown: failed to land, an unknown error and unlisted codes, which may still land', async () => {
    const cases: [Answer, string][] = [
      [executeFailed(-1000), 'failed_to_land'],
      [executeFailed(-2000), 'failed_to_land'],
      [executeFailed(-1001), 'unknown_error'],
      [executeFailed(-2001), 'unknown_error'],
      [executeFailed(-4242), 'unrecognised_code'],
      [{ status: 200, text: 'not json' }, 'unreadable'],
      [{ status: 502, text: 'Bad gateway' }, 'server_error'],
    ];
    for (const [answer, reason] of cases) {
      const { client, order, signedTransaction } = setup([answer]);
      const outcome = await client.execute({ order, signedTransaction });
      expect(outcome).toMatchObject({ kind: 'unknown', reason });
    }
  });

  it('unknown after a 500, keeping the signature Jupiter returned for the lookup', async () => {
    const returned = signatureOf(LANDED_SIGNATURE_BYTE);
    const { client, order, signedTransaction } = setup(
      [executeServerError(returned)],
      GASLESS_ORDER,
    );
    const outcome = await client.execute({ order, signedTransaction });
    expect(outcome).toMatchObject({
      kind: 'unknown',
      reason: 'server_error',
      lookup: { transactionId: returned, takerSignature: signatureOf(), taker: TAKER },
    });
  });

  it('looks up the taker-paid transaction by its own ID, whatever a 500 returned', async () => {
    const { client, order, signedTransaction, takerSignature } = setup([
      executeServerError(signatureOf(LANDED_SIGNATURE_BYTE)),
    ]);
    const outcome = await client.execute({ order, signedTransaction });
    expect(outcome).toMatchObject({ kind: 'unknown', lookup: { transactionId: takerSignature } });
  });

  it('not sent: 401 and 403 come from the gateway', async () => {
    const { client, order, signedTransaction } = setup([{ status: 403, body: {} }]);
    expect(await client.execute({ order, signedTransaction })).toEqual({
      kind: 'not_sent',
      reason: 'unauthorized',
      retryAtMs: null,
    });
  });
});

describe('execute: no answer at all', () => {
  it('unknown after the timeout, with what the lookup needs', async () => {
    const { client, order, signedTransaction, clock, takerSignature } = setup(['hang']);
    const pending = client.execute({ order, signedTransaction });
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
        lastValidBlockHeight: 389_122_417n,
        expiresAtMs: null,
      },
    });
  });

  it('unknown after a network failure, never thrown', async () => {
    const { client, order, signedTransaction } = setup(['network']);
    expect(await client.execute({ order, signedTransaction })).toMatchObject({
      kind: 'unknown',
      reason: 'network',
    });
  });

  it('has no transaction ID to look up when someone else pays the fee', async () => {
    const { client, order, signedTransaction, clock } = setup(['hang'], MARKET_MAKER_ORDER);
    const pending = client.execute({ order, signedTransaction });
    await flush();
    clock.advance(60_000);
    const outcome = await pending;
    expect(outcome).toMatchObject({
      kind: 'unknown',
      lookup: { transactionId: null, expiresAtMs: clock.now() - 60_000 + 35_000 },
    });
  });
});
