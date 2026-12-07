import { describe, expect, it } from 'vitest';
import {
  checkSolReserve,
  largestSolOutgoing,
  reserveMessage,
  simulatedSolFlow,
  SOL_RESERVE_LAMPORTS,
} from '../sol-reserve';

const SOL = 1_000_000_000n;
const FEE = 5_000n;

describe('checkSolReserve', () => {
  it('keeps 0.005 SOL', () => {
    expect(SOL_RESERVE_LAMPORTS).toBe(5_000_000n);
  });

  it('allows a send that leaves exactly 0.005 SOL, and refuses one lamport more', () => {
    const balance = SOL;
    const exact = balance - FEE - SOL_RESERVE_LAMPORTS;
    expect(checkSolReserve({ balance, outgoing: exact, fees: FEE })).toEqual({ ok: true });
    expect(checkSolReserve({ balance, outgoing: exact + 1n, fees: FEE })).toEqual({
      ok: false,
      reason: 'sol_reserve',
      largestOutgoing: exact,
    });
  });

  it('counts fees and rent against the reserve too', () => {
    const rent = 2_039_280n;
    const balance = SOL_RESERVE_LAMPORTS + FEE + rent;
    expect(checkSolReserve({ balance, outgoing: 0n, fees: FEE + rent }).ok).toBe(true);
    expect(checkSolReserve({ balance: balance - 1n, outgoing: 0n, fees: FEE + rent })).toEqual({
      ok: false,
      reason: 'sol_reserve',
      largestOutgoing: 0n,
    });
  });

  it('lets a wallet under the reserve take a gasless swap that spends no SOL', () => {
    expect(checkSolReserve({ balance: 1_000_000n, outgoing: 0n, fees: 0n }).ok).toBe(true);
  });

  it('lets a wallet under the reserve swap into SOL when it gains more than the fee', () => {
    const flow = { balance: 1_000_000n, outgoing: 0n, fees: FEE };
    expect(checkSolReserve({ ...flow, incoming: FEE }).ok).toBe(true);
    expect(checkSolReserve({ ...flow, incoming: FEE - 1n }).ok).toBe(false);
  });

  it('refuses a send larger than the balance', () => {
    expect(checkSolReserve({ balance: SOL, outgoing: 2n * SOL, fees: FEE }).ok).toBe(false);
  });

  it('treats negative lamports as a bug', () => {
    expect(() => checkSolReserve({ balance: SOL, outgoing: -1n, fees: FEE })).toThrow(RangeError);
  });
});

describe('largestSolOutgoing, for "send everything"', () => {
  it('is the balance less the fee and the reserve', () => {
    expect(largestSolOutgoing(SOL, FEE)).toBe(SOL - FEE - SOL_RESERVE_LAMPORTS);
  });

  it('passes the reserve check when sent in full', () => {
    const balance = 123_456_789n;
    const all = largestSolOutgoing(balance, FEE);
    expect(checkSolReserve({ balance, outgoing: all, fees: FEE }).ok).toBe(true);
    expect(checkSolReserve({ balance, outgoing: all + 1n, fees: FEE }).ok).toBe(false);
  });

  it('is 1 lamport when one lamport is spare, and 0 when none is', () => {
    expect(largestSolOutgoing(SOL_RESERVE_LAMPORTS + FEE + 1n, FEE)).toBe(1n);
    expect(largestSolOutgoing(SOL_RESERVE_LAMPORTS + FEE, FEE)).toBe(0n);
    expect(largestSolOutgoing(0n, FEE)).toBe(0n);
  });
});

describe('simulatedSolFlow', () => {
  it('checks the exact simulated balance: 0.005 SOL left passes, a lamport less fails', () => {
    const before = SOL;
    expect(checkSolReserve(simulatedSolFlow(before, SOL_RESERVE_LAMPORTS)).ok).toBe(true);
    expect(checkSolReserve(simulatedSolFlow(before, SOL_RESERVE_LAMPORTS - 1n)).ok).toBe(false);
  });

  it('passes a transaction that ends with more SOL than it started with', () => {
    expect(checkSolReserve(simulatedSolFlow(1_000n, 9_000_000n)).ok).toBe(true);
  });
});

describe('reserveMessage', () => {
  it('says how much SOL can go, exactly', () => {
    expect(
      reserveMessage({ ok: false, reason: 'sol_reserve', largestOutgoing: 994_995_000n }),
    ).toEqual({
      key: 'sol_reserve',
      values: { max: '0.994995' },
    });
  });

  it('says there is not enough SOL when none can go', () => {
    expect(reserveMessage({ ok: false, reason: 'sol_reserve', largestOutgoing: 0n })).toEqual({
      key: 'sol_reserve_empty',
    });
  });
});
