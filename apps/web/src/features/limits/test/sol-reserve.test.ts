import { describe, expect, it } from 'vitest';
import {
  checkSolReserve,
  FEE_CAP_LAMPORTS,
  largestSolOutgoing,
  reserveMessage,
  simulatedSolSpend,
  SOL_RESERVE_LAMPORTS,
} from '../sol-reserve';

const SOL = 1_000_000_000n;
const FEE = 5_000n;
/** A token account's deposit (rent), as mainnet asked on 1 Dec 2026. */
const DEPOSIT = 1_488_440n;

describe('checkSolReserve', () => {
  it('keeps 0.005 SOL, and caps the fee at 0.001 SOL', () => {
    expect(SOL_RESERVE_LAMPORTS).toBe(5_000_000n);
    expect(FEE_CAP_LAMPORTS).toBe(1_000_000n);
  });

  it('lets a wallet holding 0.004 SOL send tokens when the fee is its only SOL cost', () => {
    expect(checkSolReserve({ balance: 4_000_000n, outgoing: 0n, fee: FEE })).toEqual({ ok: true });
  });

  it('refuses the same send when it would also pay an account deposit', () => {
    expect(checkSolReserve({ balance: 4_000_000n, outgoing: DEPOSIT, fee: FEE })).toEqual({
      ok: false,
      reason: 'sol_reserve',
      largestOutgoing: 0n,
    });
  });

  it('allows a deposit that leaves exactly 0.005 SOL, the fee coming out of the reserve', () => {
    const balance = SOL_RESERVE_LAMPORTS + DEPOSIT;
    expect(checkSolReserve({ balance, outgoing: DEPOSIT, fee: FEE }).ok).toBe(true);
    expect(checkSolReserve({ balance: balance - 1n, outgoing: DEPOSIT, fee: FEE }).ok).toBe(false);
  });

  it('refuses a SOL send that would leave 0.0049 SOL after the amount', () => {
    const balance = SOL;
    const leaving0049 = balance - 4_900_000n;
    expect(checkSolReserve({ balance, outgoing: leaving0049, fee: FEE })).toEqual({
      ok: false,
      reason: 'sol_reserve',
      largestOutgoing: balance - SOL_RESERVE_LAMPORTS,
    });
  });

  it('allows a SOL send that leaves exactly 0.005 SOL after the amount, and refuses a lamport more', () => {
    const exact = SOL - SOL_RESERVE_LAMPORTS;
    expect(checkSolReserve({ balance: SOL, outgoing: exact, fee: FEE }).ok).toBe(true);
    expect(checkSolReserve({ balance: SOL, outgoing: exact + 1n, fee: FEE }).ok).toBe(false);
  });

  it('allows a fee up to the cap, even from a wallet under the reserve, and refuses more', () => {
    const balance = 2_000_000n;
    expect(checkSolReserve({ balance, outgoing: 0n, fee: FEE_CAP_LAMPORTS }).ok).toBe(true);
    expect(checkSolReserve({ balance, outgoing: 0n, fee: FEE_CAP_LAMPORTS + 1n })).toEqual({
      ok: false,
      reason: 'fee_over_cap',
    });
  });

  it('refuses a fee the wallet cannot pay at all, as short of the fee', () => {
    expect(checkSolReserve({ balance: FEE - 1n, outgoing: 0n, fee: FEE })).toEqual({
      ok: false,
      reason: 'fee_short',
    });
    expect(checkSolReserve({ balance: FEE, outgoing: 0n, fee: FEE }).ok).toBe(true);
  });

  it('reports a deposit under the reserve as the reserve, even when the fee is short too', () => {
    expect(checkSolReserve({ balance: 1_000n, outgoing: 500n, fee: FEE })).toMatchObject({
      reason: 'sol_reserve',
    });
  });

  it('lets a wallet with no SOL at all take a gasless swap', () => {
    expect(checkSolReserve({ balance: 0n, outgoing: 0n, fee: 0n }).ok).toBe(true);
  });

  it('treats negative lamports as a bug', () => {
    expect(() => checkSolReserve({ balance: SOL, outgoing: -1n, fee: FEE })).toThrow(RangeError);
  });
});

describe('largestSolOutgoing, for "send everything"', () => {
  it('is everything above the reserve, since the fee may come out of it', () => {
    expect(largestSolOutgoing(SOL)).toBe(SOL - SOL_RESERVE_LAMPORTS);
  });

  it('passes the reserve check when sent in full, with a fee at the cap', () => {
    const balance = 123_456_789n;
    const all = largestSolOutgoing(balance);
    expect(checkSolReserve({ balance, outgoing: all, fee: FEE_CAP_LAMPORTS }).ok).toBe(true);
    expect(checkSolReserve({ balance, outgoing: all + 1n, fee: FEE }).ok).toBe(false);
  });

  it('is 1 lamport just above the reserve, and 0 at or under it', () => {
    expect(largestSolOutgoing(SOL_RESERVE_LAMPORTS + 1n)).toBe(1n);
    expect(largestSolOutgoing(SOL_RESERVE_LAMPORTS)).toBe(0n);
    expect(largestSolOutgoing(4_000_000n)).toBe(0n);
  });
});

describe('simulatedSolSpend', () => {
  it('splits the simulated drop into the fee and everything else', () => {
    expect(simulatedSolSpend(SOL, SOL - 100n - FEE, FEE)).toEqual({
      balance: SOL,
      outgoing: 100n,
      fee: FEE,
    });
  });

  it('passes a token send from 0.004 SOL whose only cost was the fee', () => {
    const before = 4_000_000n;
    expect(checkSolReserve(simulatedSolSpend(before, before - FEE, FEE)).ok).toBe(true);
  });

  it('refuses a simulated deposit that dips into the reserve', () => {
    const before = 4_000_000n;
    expect(checkSolReserve(simulatedSolSpend(before, before - DEPOSIT - FEE, FEE)).ok).toBe(false);
  });

  it('counts nothing as outgoing when the transaction brought SOL in', () => {
    expect(simulatedSolSpend(1_000n, 9_000_000n, FEE).outgoing).toBe(0n);
  });
});

describe('reserveMessage', () => {
  it('says how much SOL can go, exactly', () => {
    const verdict = { ok: false, reason: 'sol_reserve', largestOutgoing: 994_995_000n } as const;
    expect(reserveMessage(verdict)).toEqual({ key: 'sol_reserve', values: { max: '0.994995' } });
  });

  it('says there is not enough SOL when none can go', () => {
    const verdict = { ok: false, reason: 'sol_reserve', largestOutgoing: 0n } as const;
    expect(reserveMessage(verdict)).toEqual({ key: 'sol_reserve_empty' });
  });

  it('says the fee is too high', () => {
    expect(reserveMessage({ ok: false, reason: 'fee_over_cap' })).toEqual({ key: 'fee_over_cap' });
  });

  it('says only the fee is short when that is all that is missing', () => {
    expect(reserveMessage({ ok: false, reason: 'fee_short' })).toEqual({ key: 'fee_short' });
  });
});
