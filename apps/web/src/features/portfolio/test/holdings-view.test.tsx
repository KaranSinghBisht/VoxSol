import { describe, expect, it } from 'vitest';
import { renderScreen, wordsOf } from '@/testing/render-screen';
import { formatReadTime } from '../display';
import type { AllowanceHoldings, Holdings, TokenHolding } from '../holdings';
import { HoldingsView } from '../holdings-view';
import type { PortfolioProblem } from '../portfolio-view';
import { TokenList } from '../token-list';

const SOL: TokenHolding = {
  symbol: 'SOL',
  amount: '2',
  price: 18_000,
  value: 36_000,
  change24hPct: 1,
};
const USDC: TokenHolding = {
  symbol: 'USDC',
  amount: '10',
  price: 90,
  value: 900,
  change24hPct: 0,
};
const NO_SOL: TokenHolding = { ...SOL, amount: '0', value: 0 };
const HELD: AllowanceHoldings = { state: 'held', value: 900, tokens: [USDC] };

interface Drawn {
  readonly locale?: 'en' | 'hi';
  readonly refreshing?: boolean;
  readonly problem?: PortfolioProblem | null;
}

function markup(changes: Partial<Holdings>, drawn: Drawn = {}): string {
  const holdings: Holdings = {
    currency: 'INR',
    fxDate: '2026-12-24',
    total: 36_000,
    change24hPct: 1,
    partial: false,
    pricesUnavailable: false,
    tokens: [SOL],
    allowance: { state: 'none' },
    ...changes,
  };
  return renderScreen(
    <>
      <HoldingsView
        holdings={holdings}
        updatedAt={0}
        refreshing={drawn.refreshing ?? false}
        problem={drawn.problem ?? null}
        onRefresh={() => undefined}
      />
      <TokenList holdings={holdings} />
    </>,
    drawn.locale,
  );
}

const draw = (changes: Partial<Holdings>, drawn: Drawn = {}) => wordsOf(markup(changes, drawn));

describe('the balances card', () => {
  it('shows the total, what it covers, and a row for each token', () => {
    const total = draw({ total: 36_900, tokens: [SOL, USDC] });
    expect(total).toMatch(/^Total value, SOL, USDC and USDT ₹36,900\.00 /);
    expect(total).toContain('▲ Up 1.0% in 24 hours');
    const words = draw({ tokens: [SOL, USDC] });
    expect(words).toContain('SOL Solana ₹36,000.00 2 SOL');
    expect(words).toContain('USDC USD Coin ₹900.00 10 USDC');
  });

  it('says how the total moved in a day, and never that an unknown change was none', () => {
    expect(draw({ change24hPct: 2.14 })).toContain('▲ Up 2.1% in 24 hours');
    expect(draw({ change24hPct: -2.14 })).toContain('▼ Down 2.1% in 24 hours');
    const flat = draw({ change24hPct: 0.01 });
    expect(flat).toContain('No change in 24 hours');
    expect(flat).not.toMatch(/[▲▼]/);
    const unknown = draw({ change24hPct: null });
    expect(unknown).toContain('24-hour change unavailable');
    expect(unknown).not.toContain('No change');
  });

  it('says which values are missing for want of a price, and that the total leaves them out', () => {
    const noPrice: TokenHolding = { ...USDC, price: null, value: null, change24hPct: null };
    const words = draw({ partial: true, tokens: [SOL, noPrice] });
    expect(words).toContain('Some prices are unavailable, so the total leaves those tokens out.');
    expect(words).toContain('USDC USD Coin Price unavailable 10 USDC');
    expect(draw({})).not.toContain('unavailable');
  });

  it('shows the amounts, and no total, when there are no prices at all', () => {
    const unpriced: TokenHolding = { ...SOL, price: null, value: null, change24hPct: null };
    const words = draw({
      total: null,
      change24hPct: null,
      partial: true,
      pricesUnavailable: true,
      tokens: [unpriced],
    });
    expect(words).toMatch(/^Total value, SOL, USDC and USDT Price unavailable /);
    expect(words).toContain('Prices are unavailable right now, so values are missing.');
    expect(words).toContain('SOL Solana Price unavailable 2 SOL');
    // There is no total for a token to be left out of.
    expect(words).not.toContain('the total leaves those tokens out');
  });

  it('tells a new user how to add money, with nothing about change or prices', () => {
    const empty = { total: 0, change24hPct: null, tokens: [NO_SOL] };
    const words = draw(empty);
    expect(words).toContain('No SOL, USDC or USDT yet. Add money with your address below.');
    expect(words).not.toContain('24-hour');
    expect(words).not.toContain('SOL Solana');
    expect(draw({ ...empty, total: null, pricesUnavailable: true })).not.toContain('right now');
  });

  it('is not empty while any one token is held', () => {
    const words = draw({ total: 900, tokens: [NO_SOL, USDC] });
    expect(words).not.toContain('No SOL, USDC or USDT yet');
    expect(words).toContain('USDC USD Coin ₹900.00 10 USDC');
    expect(words).toContain('in 24 hours');
  });

  it('says when it was updated, that it is loading, or why it could not be', () => {
    const time = formatReadTime(0, 0, 'en');
    expect(draw({})).toContain(`Updated ${time} Refresh`);
    expect(draw({}, { refreshing: true })).toContain('Loading your balances… Refresh');
    expect(draw({}, { problem: 'slow-down' })).toContain('Too many refreshes.');
    // The balances on screen are the ones from before, and it says from when.
    expect(draw({}, { problem: 'error' })).toContain(
      `Couldn't refresh. Showing balances from ${time}.`,
    );
    expect(draw({}, { problem: 'error', refreshing: true })).not.toContain("Couldn't refresh");
  });

  it('keeps the refresh button there while it refreshes, marked as not to be pressed', () => {
    expect(markup({}, { refreshing: true })).toContain('aria-disabled="true"');
    expect(markup({}, { refreshing: false })).toContain('aria-disabled="false"');
  });

  it('makes a failed refresh stand out from the quiet line of a good one', () => {
    const status = (drawn: Drawn) =>
      /<p role="status" class="([^"]*)"/.exec(markup({}, drawn))?.[1];
    expect(status({})).toContain('text-muted-foreground');
    expect(status({ problem: 'error' })).not.toContain('text-muted-foreground');
  });
});

describe('the balances card with an AI allowance', () => {
  it('gives it a row with its value and each amount, and says the total covers it', () => {
    const words = draw({ total: 36_900, allowance: HELD });
    expect(words).toContain('₹36,900.00');
    expect(words).toContain('SOL, USDC and USDT, with your AI allowance');
    expect(words).toContain('AI allowance Kept apart from your main wallet ₹900.00 10 USDC');
  });

  it('says the same in Hindi', () => {
    const words = draw({ total: 36_900, allowance: HELD }, { locale: 'hi' });
    expect(words).toContain('आपके AI allowance समेत');
    expect(words).toContain('आपके मुख्य वॉलेट से अलग रखा हुआ');
  });

  it('mentions none to a user who has none', () => {
    expect(draw({})).not.toContain('allowance');
  });

  it('says the total leaves it out when it could not be read', () => {
    const words = draw({ allowance: { state: 'unavailable' } });
    expect(words).toContain(
      "Couldn't read your AI allowance just now, so the total leaves it out.",
    );
    expect(words).not.toContain('with your AI allowance');
  });

  it('never calls a wallet empty while its allowance holds money, or might', () => {
    const empty = { total: 0, change24hPct: null, tokens: [NO_SOL] };
    const nothingYet = 'No SOL, USDC or USDT yet.';
    expect(draw(empty)).toContain(nothingYet);
    expect(draw({ ...empty, total: 900, allowance: HELD })).not.toContain(nothingYet);
    expect(draw({ ...empty, allowance: { state: 'unavailable' } })).not.toContain(nothingYet);
  });

  it('shows its exact amounts when it has no prices', () => {
    const words = draw({
      total: null,
      pricesUnavailable: true,
      partial: true,
      allowance: { state: 'held', value: null, tokens: [{ ...USDC, price: null, value: null }] },
    });
    expect(words).toContain(
      'AI allowance Kept apart from your main wallet Price unavailable 10 USDC',
    );
    expect(words).not.toContain('₹900');
  });
});
