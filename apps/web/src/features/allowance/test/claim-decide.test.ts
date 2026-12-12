import type { Db } from '@voxsol/db';
import { describe, expect, it } from 'vitest';
import { runClaim, type ClaimInput } from '../server/claim-decide';
import { answerClaim } from '../server/routes';
import { pairNearPyth } from '../server/claim-pyth';

const DB = {} as Db;
const INPUT: ClaimInput = {
  requestId: '11111111-1111-4111-8111-111111111111',
  signature: 'sig',
  baseUnits: '1000000',
  sol: null,
};

const waiting = {
  kind: 'send' as const,
  from: null,
  token: 'USDC' as const,
  amount: '1',
  unit: 'token' as const,
};

describe('deciding a claim', () => {
  it('answers request_paused before reading the ask', async () => {
    const result = await runClaim(
      DB,
      'user',
      { AI_PAUSED: '1' },
      INPUT,
      () => Promise.reject(new Error('read')),
      () => Promise.reject(new Error('claim')),
    );
    expect(result).toBe('request_paused');
  });

  it('does not store units that the screen could not have shown', async () => {
    let claims = 0;
    const result = await runClaim(
      DB,
      'user',
      {},
      { ...INPUT, baseUnits: '2' },
      () => Promise.resolve(waiting),
      () => {
        claims += 1;
        return Promise.resolve('claimed');
      },
    );
    expect(result).toBe('request_gone');
    expect(claims).toBe(0);
  });

  it('stores a token amount that matches the ask', async () => {
    let stored = '';
    const result = await runClaim(
      DB,
      'user',
      {},
      INPUT,
      () => Promise.resolve(waiting),
      (_db, _user, _id, _sig, units) => {
        stored = units;
        return Promise.resolve('claimed');
      },
    );
    expect(result).toBe('claimed');
    expect(stored).toBe('1000000');
  });

  it('refuses a SOL rupee pair more than 15% from the server Pyth price', async () => {
    let claims = 0;
    const far = { price: 200_000_000n, conf: 0n, portfolio: 200_000_000n };
    const result = await runClaim(
      DB,
      'user',
      {},
      { ...INPUT, baseUnits: '500000000', sol: far },
      () =>
        Promise.resolve({
          kind: 'send',
          from: null,
          token: 'SOL',
          amount: '102',
          unit: 'inr',
        }),
      () => {
        claims += 1;
        return Promise.resolve('claimed');
      },
      () => Promise.resolve({ price: 100_000_000n, conf: 0n }),
    );
    expect(result).toBe('request_gone');
    expect(claims).toBe(0);
  });

  it('refuses a SOL rupee claim when the server cannot read Pyth', async () => {
    let claims = 0;
    const near = { price: 100_000_000n, conf: 0n, portfolio: 100_000_000n };
    const result = await runClaim(
      DB,
      'user',
      {},
      { ...INPUT, baseUnits: '1000000000', sol: near },
      () =>
        Promise.resolve({
          kind: 'send',
          from: null,
          token: 'SOL',
          amount: '102',
          unit: 'inr',
        }),
      () => {
        claims += 1;
        return Promise.resolve('claimed');
      },
      () => Promise.resolve(null),
    );
    expect(result).toBe('request_gone');
    expect(claims).toBe(0);
  });

  it('does not read Pyth for a token claim or for SOL in dollars', async () => {
    let reads = 0;
    const read = () => {
      reads += 1;
      return Promise.resolve({ price: 100_000_000n, conf: 0n });
    };
    const claim = () => Promise.resolve('claimed' as const);
    const token = await runClaim(
      DB,
      'user',
      {},
      INPUT,
      () => Promise.resolve(waiting),
      claim,
      read,
    );
    const dollars = await runClaim(
      DB,
      'user',
      {},
      {
        ...INPUT,
        baseUnits: '1000000000',
        sol: { price: 100_000_000n, conf: 0n, portfolio: 100_000_000n },
      },
      () => Promise.resolve({ kind: 'send', from: null, token: 'SOL', amount: '1', unit: 'usd' }),
      claim,
      read,
    );
    expect(token).toBe('claimed');
    expect(dollars).toBe('request_gone');
    expect(reads).toBe(0);
  });

  it('accepts a pair exactly 15% from the server price and refuses the next step', () => {
    const pyth = { price: 100n, conf: 0n };
    expect(pairNearPyth({ price: 115n, conf: 0n, portfolio: 115n }, pyth)).toBe(true);
    expect(pairNearPyth({ price: 116n, conf: 0n, portfolio: 100n }, pyth)).toBe(false);
    expect(pairNearPyth({ price: 100n, conf: 0n, portfolio: 116n }, pyth)).toBe(false);
  });

  it('refuses a pair whose confidence is wider than the server allows', () => {
    const pyth = { price: 10_000n, conf: 0n };
    expect(pairNearPyth({ price: 10_000n, conf: 101n, portfolio: 10_000n }, pyth)).toBe(false);
  });

  it('refuses a pair whose price plus confidence is more than 15% from Pyth', () => {
    const pyth = { price: 10_000n, conf: 0n };
    expect(pairNearPyth({ price: 11_400n, conf: 101n, portfolio: 11_400n }, pyth)).toBe(false);
  });

  it('accepts a pair just inside the confidence limit and the 15% band', () => {
    const pyth = { price: 10_000n, conf: 0n };
    expect(pairNearPyth({ price: 11_400n, conf: 100n, portfolio: 11_400n }, pyth)).toBe(true);
    expect(pairNearPyth({ price: 10_000n, conf: 100n, portfolio: 10_000n }, pyth)).toBe(true);
  });

  it('writes nothing when the request has already ended', async () => {
    const controller = new AbortController();
    controller.abort();
    let claims = 0;
    let seen: AbortSignal | undefined;
    const sol = { price: 100_000_000n, conf: 0n, portfolio: 100_000_000n };
    const result = await runClaim(
      DB,
      'user',
      {},
      { ...INPUT, baseUnits: '1000000000', sol },
      () =>
        Promise.resolve({
          kind: 'send',
          from: null,
          token: 'SOL',
          amount: '102',
          unit: 'inr',
        }),
      () => {
        claims += 1;
        return Promise.resolve('claimed');
      },
      (_env, signal) => {
        seen = signal;
        return Promise.resolve({ price: 100_000_000n, conf: 0n });
      },
      controller.signal,
    );
    expect(seen?.aborted).toBe(true);
    expect(claims).toBe(0);
    expect(result).toBe('request_gone');
  });

  it('writes nothing for a token ask when the request has already ended', async () => {
    const controller = new AbortController();
    controller.abort();
    let claims = 0;
    let pythReads = 0;
    const result = await runClaim(
      DB,
      'user',
      {},
      INPUT,
      () => Promise.resolve(waiting),
      () => {
        claims += 1;
        return Promise.resolve('claimed');
      },
      () => {
        pythReads += 1;
        return Promise.resolve(null);
      },
      controller.signal,
    );
    expect(result).toBe('request_gone');
    expect(claims).toBe(0);
    expect(pythReads).toBe(0);
  });
});

describe('the claim route', () => {
  type Call = Parameters<typeof answerClaim>[0];

  function callWith(signal: AbortSignal, logged: string[]): Call {
    return {
      db: DB,
      user: { id: 'user' } as Call['user'],
      input: { requestId: INPUT.requestId, signature: 'sig', baseUnits: '1000000' },
      signal,
      log: (event: string) => {
        logged.push(event);
      },
    };
  }

  it('hands the request signal to the claim, and refuses with its code', async () => {
    const ended = new AbortController();
    ended.abort();
    let seen: AbortSignal | undefined;
    const logged: string[] = [];
    const decide: typeof runClaim = (_db, _user, _env, _input, _read, _claim, _pyth, signal) => {
      seen = signal;
      return Promise.resolve('request_gone');
    };
    const answer = await answerClaim(callWith(ended.signal, logged), {}, decide);
    expect(seen).toBe(ended.signal);
    expect(answer).toEqual({ ok: false, error: 'request_gone' });
    expect(logged).toEqual(['allowance.claim']);
  });

  it('answers a stored claim with its outcome', async () => {
    const decide: typeof runClaim = () => Promise.resolve('claimed');
    const answer = await answerClaim(callWith(new AbortController().signal, []), {}, decide);
    expect(answer).toEqual({ ok: true, status: 200, body: { outcome: 'claimed' } });
  });
});
