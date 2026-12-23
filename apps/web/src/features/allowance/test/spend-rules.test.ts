import { getAddressDecoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { openedWithoutPayRole, unreadPayee } from '../gate/spend';
import { payeeCode } from '../gate/spend-payee';
import { submitAllowance } from '../gate/submit';
import { issuePermit } from '../gate/permit';
import { FRESH_PERMIT_MS } from '../gate/constants';
import type { PermitSummary } from '../gate/summary';
import type { Holdings } from '@/features/portfolio/holdings';
import { allowanceJournal } from '../gate/journal';
import { pricesFromHoldings } from '../spend/amounts';
import { missingPayee, payPersonCode, roleCode } from '../spend/can-spend';
import { memoryDatabase } from './memory';

const ADDRESS = getAddressDecoder().decode(new Uint8Array(32).fill(4));

describe('each contact and payee check on its own', () => {
  it('refuses an unknown uncovered person, a known uncovered token, and a missing destination', () => {
    expect(payPersonCode({ covered: false, known: false, listed: false })).toBe('not_a_contact');
    expect(payPersonCode({ covered: false, known: true, listed: false })).toBe('token_not_covered');
    expect(payPersonCode({ covered: true, known: false, listed: true })).toBe('not_a_contact');
    expect(payPersonCode({ covered: true, known: true, listed: false })).toBe('not_a_contact');
    expect(payPersonCode({ covered: true, known: true, listed: true })).toBeNull();
  });

  it('refuses a missing pay role in canSpend and again at the gate', () => {
    expect(roleCode(null, 'pay')).toBe('not_a_contact');
    expect(roleCode(null, 'trade')).toBe('token_not_covered');
    expect(roleCode(1, 'pay')).toBeNull();
    expect(openedWithoutPayRole(null)).toBe('not_a_contact');
    expect(openedWithoutPayRole(2)).toBeNull();
  });

  it('refuses a missing payee account at each place that looks', () => {
    expect(missingPayee(false)).toBe('payee_no_account');
    expect(missingPayee(true)).toBeNull();
    expect(payeeCode(null, ADDRESS, ADDRESS)).toBe('payee_no_account');
    expect(unreadPayee(null, null)).toBe('payee_no_account');
    expect(unreadPayee('payee_owner', null)).toBe('payee_owner');
  });
});

function holdings(price: number): Holdings {
  return {
    currency: 'INR',
    fxDate: null,
    total: null,
    change24hPct: null,
    partial: false,
    pricesUnavailable: false,
    tokens: [
      { symbol: 'USDC', amount: '1', price, value: price, change24hPct: null },
      { symbol: 'USDT', amount: '1', price, value: price, change24hPct: null },
    ],
    allowance: { state: 'none' },
  };
}

describe('a rupee price outside the setup band', () => {
  it('refuses a quote below 88 or above 102 rupees per dollar', () => {
    expect(pricesFromHoldings(holdings(50), 'USDC')).toBeNull();
    expect(pricesFromHoldings(holdings(110), 'USDT')).toBeNull();
    expect(pricesFromHoldings(holdings(90), 'USDC')).not.toBeNull();
  });
});

function summary(operation: 'pay' | 'trade' | 'stop'): PermitSummary {
  return {
    operation,
    config: ADDRESS,
    signer: ADDRESS,
    observed: {
      movements: [],
      fee: { payer: ADDRESS, paidByUser: false, base: 5_000n, priority: 0n },
      deposits: {
        intoOwnAccounts: 0n,
        refundedFromOwnAccounts: 0n,
        openedForOthers: [],
        openedOwnAccounts: [],
      },
      authorityChanges: [],
      closedAccounts: [],
      wallet: { lamportsBefore: 0n, lamportsAfter: 0n },
      accounts: [],
    },
    feeLamports: 5_000n,
    leftBehind: [],
    stuck: [],
    staleAtMs: FRESH_PERMIT_MS,
    removedRoleIds: [],
    remainingRoleIds: [],
    rentTo: ADDRESS,
    continues: false,
  };
}

describe('the public send', () => {
  it('does not broadcast a pay or a trade', async () => {
    let sends = 0;
    const journal = allowanceJournal(() => memoryDatabase().factory);
    const permit = issuePermit({
      summary: summary('pay'),
      wire: new Uint8Array([1]),
      messageBytes: new Uint8Array([1]),
      operation: 'pay',
      signer: ADDRESS,
      config: ADDRESS,
      now: () => 0,
      mintedAtMs: 0,
      lastValidBlockHeight: 1n,
      chainSlot: 1n,
    });
    const sent = await submitAllowance({
      permit,
      signed: new Uint8Array([1]),
      userId: 'user',
      chain: {
        sendTransaction: () => {
          sends += 1;
          return Promise.resolve({ ok: true, value: 'x' });
        },
      },
      journal,
    });
    expect(sent).toEqual({ ok: false, code: 'invalid_input' });
    const traded = await submitAllowance({
      permit: issuePermit({
        summary: summary('trade'),
        wire: new Uint8Array([2]),
        messageBytes: new Uint8Array([2]),
        operation: 'trade',
        signer: ADDRESS,
        config: ADDRESS,
        now: () => 0,
        mintedAtMs: 0,
        lastValidBlockHeight: 1n,
        chainSlot: 1n,
      }),
      signed: new Uint8Array([2]),
      userId: 'user',
      chain: {
        sendTransaction: () => {
          sends += 1;
          return Promise.resolve({ ok: true, value: 'x' });
        },
      },
      journal,
    });
    expect(traded).toEqual({ ok: false, code: 'invalid_input' });
    expect(sends).toBe(0);
  });
});
