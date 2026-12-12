import { readFileSync } from 'node:fs';
import type { Db } from '@voxsol/db';
import { describe, expect, it } from 'vitest';
import { runClaim, type ClaimInput } from '../server/claim-decide';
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

  it('reads Pyth the way the swap route does', () => {
    const source = readFileSync(new URL('../server/claim-pyth.ts', import.meta.url), 'utf8');
    expect(source).toContain('PYTH_SOL_USD_ACCOUNT');
    expect(source).toContain('CLOCK_SYSVAR');
    expect(source).toContain('readSolUsd');
    expect(source).toContain('getMultipleAccounts');
  });

  it('is what the claim route calls', () => {
    const source = readFileSync(new URL('../server/routes.ts', import.meta.url), 'utf8');
    const claim = source.slice(source.indexOf('function allowanceClaim'));
    expect(claim).toContain('runClaim');
    expect(claim).not.toContain('claimAllowanceSignature');
    expect(claim).not.toContain('allowanceRelease');
  });
});
