import { REFUSAL_REASONS } from '@voxsol/solana/verify';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { ORACLE_REFUSALS } from '@/features/chain/sol-usd-oracle';
import { SIGNING_FAILURES } from '@/features/signing/signing-failure';
import { SWAP_MISMATCHES } from '../approval';
import { SWAP_ERROR_CODES, type SwapErrorBody } from '../contract';
import type { SwapRefusal } from '../swap-state';
import { SWAP_FAILURES_SEEN } from '../swap-state';
import { swapWordsOf } from '../swap-words';

const CATALOGS = { en, hi } as const;

function lookup(catalog: Record<string, unknown>, namespace: string, key: string): unknown {
  let node: unknown = catalog[namespace];
  for (const part of key.split('.')) {
    node =
      typeof node === 'object' && node !== null
        ? (node as Record<string, unknown>)[part]
        : undefined;
  }
  return node;
}

/** Every refusal the controller can show, each kind with each of its reasons. */
function everyRefusal(): SwapRefusal[] {
  const server = SWAP_ERROR_CODES.flatMap((error): SwapRefusal[] => [
    { kind: 'server', error: { error } },
    { kind: 'server', error: { error, valueInr: '10800.00', maxSol: '0.007', feePercent: '3.50' } },
  ]);
  return [
    ...server,
    ...REFUSAL_REASONS.map((reason): SwapRefusal => ({ kind: 'check', reason })),
    ...SWAP_MISMATCHES.map((mismatch): SwapRefusal => ({
      kind: 'approval',
      refusal: { kind: 'mismatch', mismatch },
    })),
    { kind: 'approval', refusal: { kind: 'valuation', reason: 'token_not_pegged' } },
    { kind: 'approval', refusal: { kind: 'valuation', reason: 'rate_out_of_band' } },
    { kind: 'approval', refusal: { kind: 'fee', feePercent: '3.50' } },
    { kind: 'approval', refusal: { kind: 'rate', reason: 'out_of_bound' } },
    { kind: 'approval', refusal: { kind: 'rate', reason: 'out_of_bound_stable' } },
    { kind: 'approval', refusal: { kind: 'rate', reason: 'oracle_needed' } },
    ...ORACLE_REFUSALS.map((reason): SwapRefusal => ({ kind: 'oracle', reason })),
    { kind: 'oracle', reason: 'oracle_stale', ages: { slots: 401n, seconds: 95n } },
    ...SIGNING_FAILURES.map((failure): SwapRefusal => ({ kind: 'signing', failure })),
    { kind: 'preview' },
    { kind: 'signed_out' },
    { kind: 'unreachable', rateLimited: true },
    { kind: 'unreachable', rateLimited: false },
  ];
}

describe('the swap messages', () => {
  it('have the same keys in English and Hindi', () => {
    const keys = (catalog: typeof en) =>
      JSON.stringify(catalog.Swap, (_key, value: unknown) =>
        typeof value === 'string' ? '' : value,
      );
    expect(keys(hi)).toBe(keys(en));
  });

  it('word every refusal there is, in both languages', () => {
    for (const refusal of everyRefusal()) {
      const words = swapWordsOf(refusal);
      for (const catalog of Object.values(CATALOGS)) {
        const text = lookup(catalog, words.namespace, words.key);
        const named = JSON.stringify(refusal, (_key, value: unknown) =>
          typeof value === 'bigint' ? value.toString() : value,
        );
        expect(typeof text, named).toBe('string');
      }
    }
  });

  it('give the figure a refusal carries, and say it another way without one', () => {
    const words = (error: SwapErrorBody) => {
      const { key, ...rest } = swapWordsOf({ kind: 'server', error });
      return [key, 'values' in rest ? rest.values : undefined];
    };
    expect(
      swapWordsOf({ kind: 'server', error: { error: 'over_cap', valueInr: '10800.00' } }),
    ).toEqual({ namespace: 'Limits', key: 'over_cap', value: 10_800 });
    expect(words({ error: 'over_cap' })).toEqual(['errors.value_unknown', undefined]);
    expect(words({ error: 'sol_reserve', maxSol: '0.007' })).toEqual([
      'errors.sol_reserve',
      { maxSol: '0.007' },
    ]);
    expect(words({ error: 'sol_reserve' })).toEqual(['errors.sol_reserve_none', undefined]);
    expect(words({ error: 'fee_too_high', feePercent: '3.50' })).toEqual([
      'errors.fee_too_high',
      { feePercent: '3.50' },
    ]);
    expect(words({ error: 'fee_too_high' })).toEqual(['errors.fee_too_high_unknown', undefined]);
    // A figure beside another code is never shown.
    expect(words({ error: 'no_route', valueInr: '1', maxSol: '1', feePercent: '1' })).toEqual([
      'errors.no_route',
      undefined,
    ]);
  });

  it('say how old a stale price was, only when it was too old rather than dated ahead', () => {
    const aged = swapWordsOf({
      kind: 'oracle',
      reason: 'oracle_stale',
      ages: { slots: 401n, seconds: 95n },
    });
    expect(aged).toEqual({
      namespace: 'Swap',
      key: 'oracle.oracle_stale_aged',
      values: { seconds: '95', slots: '401' },
    });
    for (const catalog of Object.values(CATALOGS)) {
      const text = String(lookup(catalog, 'Swap', aged.key));
      expect(text).toContain('{seconds}');
      expect(text).toContain('{slots}');
    }
    const stale = (slots: bigint, seconds: bigint) =>
      swapWordsOf({ kind: 'oracle', reason: 'oracle_stale', ages: { slots, seconds } }).key;
    expect([stale(10n, -31n), stale(-1n, 95n), stale(0n, 95n), stale(401n, 0n)]).toEqual([
      'oracle.oracle_stale',
      'oracle.oracle_stale',
      'oracle.oracle_stale_aged',
      'oracle.oracle_stale_aged',
    ]);
  });

  it('word every outcome, and no em dash anywhere', () => {
    for (const failure of SWAP_FAILURES_SEEN) expect(typeof en.Swap.failed[failure]).toBe('string');
    expect(JSON.stringify([en.Swap, hi.Swap])).not.toContain('—');
  });
});
