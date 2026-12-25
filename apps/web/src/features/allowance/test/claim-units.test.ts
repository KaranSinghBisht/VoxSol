import { describe, expect, it } from 'vitest';
import { unitsMatchClaim, type ClaimShape } from '../spend/claim-units';
import type { SolPricePair } from '../spend/sol-amount';

const SOL: SolPricePair = { price: 100_000_000n, conf: 0n, portfolio: 100_000_000n };

function ask(patch: Partial<ClaimShape> = {}): ClaimShape {
  return { kind: 'send', amount: '1', unit: 'token', token: 'USDC', from: null, ...patch };
}

describe('units claimed for an ask', () => {
  it('matches a token amount exactly', () => {
    expect(unitsMatchClaim(ask(), 1_000_000n, null)).toBe(true);
    expect(unitsMatchClaim(ask(), 1_000_001n, null)).toBe(false);
  });

  it('accepts a rupee amount inside the dollar and rupee bands', () => {
    const rupees = ask({ amount: '200', unit: 'inr' });
    expect(unitsMatchClaim(rupees, 2_222_222n, null)).toBe(true);
    expect(unitsMatchClaim(rupees, 1_782_531n, null)).toBe(true);
    expect(unitsMatchClaim(rupees, 2_525_252n, null)).toBe(true);
    expect(unitsMatchClaim(rupees, 1_782_530n, null)).toBe(false);
    expect(unitsMatchClaim(rupees, 4_000_000n, null)).toBe(false);
  });

  it('accepts a dollar amount inside the dollar price band only', () => {
    const dollars = ask({ amount: '1', unit: 'usd' });
    expect(unitsMatchClaim(dollars, 1_000_000n, null)).toBe(true);
    expect(unitsMatchClaim(dollars, 909_090n, null)).toBe(true);
    expect(unitsMatchClaim(dollars, 1_111_111n, null)).toBe(true);
    expect(unitsMatchClaim(dollars, 2_000_000n, null)).toBe(false);
    expect(unitsMatchClaim(dollars, 909_089n, null)).toBe(false);
  });

  it('matches a SOL rupee amount to the pinned pair and refuses SOL in dollars', () => {
    const rupees = ask({ amount: '102', unit: 'inr', token: 'SOL' });
    expect(unitsMatchClaim(rupees, 1_000_000_000n, SOL)).toBe(true);
    expect(unitsMatchClaim(rupees, 1_000_000_001n, SOL)).toBe(false);
    expect(unitsMatchClaim(rupees, 1_000_000_000n, null)).toBe(false);
    expect(
      unitsMatchClaim(ask({ amount: '1', unit: 'usd', token: 'SOL' }), 1_000_000_000n, SOL),
    ).toBe(false);
  });

  it('refuses an amount of money no coin pays: under a paisa, a cent, or nothing at all', () => {
    for (const unit of ['inr', 'usd'] as const) {
      for (const amount of ['1.001', '0', '0.00', '-1', 'ten', '']) {
        expect(unitsMatchClaim(ask({ amount, unit }), 1n, null), `${amount} ${unit}`).toBe(false);
      }
    }
    const sol = ask({ amount: '102.001', unit: 'inr', token: 'SOL' });
    expect(unitsMatchClaim(sol, 1_000_000_000n, SOL)).toBe(false);
  });

  it('uses the token being sold for a swap', () => {
    const swap: ClaimShape = {
      kind: 'swap',
      amount: '1',
      unit: 'token',
      token: null,
      from: 'USDC',
    };
    expect(unitsMatchClaim(swap, 1_000_000n, null)).toBe(true);
    expect(unitsMatchClaim(swap, 1n, null)).toBe(false);
  });
});
