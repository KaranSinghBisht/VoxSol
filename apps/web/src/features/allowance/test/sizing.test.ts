import { describe, expect, it } from 'vitest';
import { MAX_CONFIDENCE_BPS } from '@/features/chain/sol-usd-oracle';
import {
  CAP_PAISE,
  HEADROOM_BPS,
  sizeAllowance,
  splitEvenly,
  worstCasePaise,
  type SolFeed,
} from '../sizing';

const SOL: SolFeed = { price: 15_000_000_000n, conf: 15_000_000n, portfolio: 15_000_000_000n };

describe('sizing', () => {
  it('refuses a rupee quote outside 88 to 102 and sizes inside it at 102', () => {
    expect(sizeAllowance(87.9, SOL, true)).toEqual({ ok: false, code: 'value_unknown' });
    expect(sizeAllowance(102.1, SOL, true)).toEqual({ ok: false, code: 'value_unknown' });
    expect(sizeAllowance(Number.NaN, SOL, true).ok).toBe(false);
    const low = sizeAllowance(88, SOL, true);
    const high = sizeAllowance(102, SOL, false);
    expect(low.ok && high.ok).toBe(true);
    if (!low.ok || !high.ok) return;
    const usdc = low.value.tokens.find((token) => token.symbol === 'USDC');
    expect(usdc?.priceMinor).toBe(10_200n);
    expect(high.value.tokens.find((token) => token.symbol === 'USDC')?.priceMinor).toBe(10_200n);
    expect(high.value.pay).toEqual([]);
    expect(low.value.pay.map((token) => token.shareBps)).toEqual([2_000, 1_000]);
  });

  it('prices SOL at the feed plus its confidence, rounded up to a paisa', () => {
    expect(sizeAllowance(90, { price: 0n, conf: 0n, portfolio: 1n }, false).ok).toBe(false);
    expect(sizeAllowance(90, { price: 1n, conf: -1n, portfolio: 1n }, false).ok).toBe(false);
    const sized = sizeAllowance(
      90,
      { price: 100_000_000n, conf: 1n, portfolio: 100_000_000n },
      false,
    );
    expect(sized.ok).toBe(true);
    if (!sized.ok) return;
    const sol = sized.value.tokens.find((token) => token.symbol === 'SOL');
    // (100_000_001 * 102 * 100 + 100_000_000 - 1) / 100_000_000 = 10201 paise.
    expect(sol?.priceMinor).toBe(10_201n);
  });

  it('locks the worst case if the rupee rate and the SOL confidence are both skipped', () => {
    const low = 88n;
    const share = 10_000n;
    const conf = share + MAX_CONFIDENCE_BPS;
    const stables = (CAP_PAISE * 7_000n * 102n) / (share * low);
    const sol = (CAP_PAISE * 3_000n * 102n * conf) / (share * low * share);
    expect(worstCasePaise()).toBe(stables + sol);
    expect(worstCasePaise()).toBe(232_512n);
  });

  it('stays within the cap at the prices it used, once the headroom rise is applied', () => {
    const sized = sizeAllowance(88, SOL, true);
    expect(sized.ok).toBe(true);
    if (!sized.ok) return;
    let paise = 0n;
    for (const token of sized.value.tokens) {
      const scale = 10n ** BigInt(token.decimals);
      paise += (token.ceiling * token.priceMinor) / scale;
    }
    const risen = (paise * (10_000n + BigInt(HEADROOM_BPS))) / 10_000n;
    expect(risen <= CAP_PAISE).toBe(true);
  });

  it('gives the first contact the remainder of an even split', () => {
    expect(splitEvenly(10n, 3)).toEqual([4n, 3n, 3n]);
    expect(splitEvenly(10n, 0)).toEqual([]);
  });

  it('does not raise the SOL ceiling when a low Pyth price stays within 15 percent', () => {
    const portfolio = 15_000_000_000n;
    const honest = sizeAllowance(90, { price: portfolio, conf: 0n, portfolio }, true);
    const forged = sizeAllowance(
      90,
      { price: (portfolio * 90n) / 100n, conf: 0n, portfolio },
      true,
    );
    expect(honest.ok && forged.ok).toBe(true);
    if (!honest.ok || !forged.ok) return;
    const honestSol = honest.value.tokens.find((token) => token.symbol === 'SOL');
    const forgedSol = forged.value.tokens.find((token) => token.symbol === 'SOL');
    expect(forgedSol?.priceMinor).toBe(1_530_000n);
    expect(forgedSol?.priceMinor).toBe(honestSol?.priceMinor);
    expect(forgedSol?.ceiling).toBe(honestSol?.ceiling);
  });

  it('refuses when Pyth and the portfolio differ by 20 percent', () => {
    const portfolio = 15_000_000_000n;
    const forged = sizeAllowance(
      90,
      { price: (portfolio * 80n) / 100n, conf: 0n, portfolio },
      true,
    );
    expect(forged).toEqual({ ok: false, code: 'value_unknown' });
  });
});
