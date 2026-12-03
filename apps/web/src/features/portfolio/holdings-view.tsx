'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { formatMoney, type CurrencyCode } from './currencies';
import { describeChange, formatReadTime, formatTokenAmount, type ChangeDirection } from './display';
import type { Holdings, TokenHolding } from './holdings';
import type { PortfolioProblem } from './portfolio-view';
import { TOKENS } from './tokens';

/** A sign before the words, for a reader who scans rather than reads. Screen readers skip it. */
const CHANGE_SIGNS: Record<Exclude<ChangeDirection, 'flat'>, string> = { up: '▲', down: '▼' };

interface HoldingsViewProps {
  readonly holdings: Holdings;
  readonly updatedAt: number;
  readonly refreshing: boolean;
  /** Why the latest refresh failed, while these holdings from before stay on screen. */
  readonly problem: PortfolioProblem | null;
  readonly onRefresh: () => void;
}

/** The total, the 24-hour change, a row per token, and when it was last updated. */
export function HoldingsView({
  holdings,
  updatedAt,
  refreshing,
  problem,
  onRefresh,
}: HoldingsViewProps) {
  const t = useTranslations('Portfolio');
  const empty = holdings.tokens.every((token) => token.amount === '0');

  return (
    <>
      <TotalValue holdings={holdings} empty={empty} />
      {empty ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {holdings.tokens.map((token) => (
            <TokenRow key={token.symbol} token={token} currency={holdings.currency} />
          ))}
        </ul>
      )}
      <RefreshRow
        updatedAt={updatedAt}
        refreshing={refreshing}
        problem={problem}
        onRefresh={onRefresh}
      />
    </>
  );
}

/**
 * The total, labelled with what it covers, since the server reads only
 * these tokens. For a wallet holding something, the 24-hour change or that
 * it is unknown, and why values are missing, when they are.
 */
function TotalValue({ holdings, empty }: { readonly holdings: Holdings; readonly empty: boolean }) {
  const t = useTranslations('Portfolio');
  const locale = useLocale();
  const { total, currency, change24hPct, partial, pricesUnavailable } = holdings;

  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-muted-foreground">
        {t('total')} <span aria-hidden="true">·</span> {t('scope')}
      </p>
      {total === null ? (
        <p className="text-2xl font-semibold">{t('priceUnavailable')}</p>
      ) : (
        <p className="text-4xl font-bold tracking-tight tabular-nums">
          {formatMoney(total, currency, locale)}
        </p>
      )}
      {!empty && <ChangeLine changePct={change24hPct} />}
      {!empty && pricesUnavailable && <p className="text-sm">{t('pricesUnavailable')}</p>}
      {partial && total !== null && <p className="text-sm">{t('partial')}</p>}
    </div>
  );
}

/** The 24-hour change, or that it is unknown: an unknown change is never shown as none. */
function ChangeLine({ changePct }: { readonly changePct: number | null }) {
  const t = useTranslations('Portfolio');
  const locale = useLocale();
  if (changePct === null) {
    return <p className="text-sm text-muted-foreground">{t('changeUnavailable')}</p>;
  }

  const { direction, percent } = describeChange(changePct, locale);
  const words =
    direction === 'flat'
      ? t('changeFlat')
      : t(direction === 'up' ? 'changeUp' : 'changeDown', { percent });

  return (
    <p className="text-sm font-medium">
      {direction !== 'flat' && <span aria-hidden="true">{CHANGE_SIGNS[direction]} </span>}
      {words}
    </p>
  );
}

function TokenRow({
  token,
  currency,
}: {
  readonly token: TokenHolding;
  readonly currency: CurrencyCode;
}) {
  const t = useTranslations('Portfolio');
  const locale = useLocale();

  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="flex flex-col">
        <span className="font-medium">{token.symbol}</span>
        <span className="text-sm text-muted-foreground">{TOKENS[token.symbol].name}</span>
      </div>
      <div className="flex min-w-0 flex-col items-end text-right">
        <span className="break-all tabular-nums">
          {formatTokenAmount(token.amount, token.symbol, locale)} {token.symbol}
        </span>
        <span className="text-sm text-muted-foreground tabular-nums">
          {token.value === null
            ? t('priceUnavailable')
            : formatMoney(token.value, currency, locale)}
        </span>
      </div>
    </li>
  );
}

/** How often the clock below looks at the time: enough to notice a new day. */
const CLOCK_TICK_MS = 60_000;

/**
 * The current time, looked at once a minute. It starts from `start`, the
 * time of the balances on screen, so rendering never reads the clock itself;
 * a tab left open overnight then shows yesterday's balances with their date.
 */
function useClock(start: number): number {
  const [now, setNow] = useState(start);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, CLOCK_TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return Math.max(now, start);
}

interface RefreshRowProps {
  readonly updatedAt: number;
  readonly refreshing: boolean;
  readonly problem: PortfolioProblem | null;
  readonly onRefresh: () => void;
}

/**
 * "Updated" and the refresh button. The time is the browser's own clock and
 * zone, since it says when this screen last heard from the server. A failed
 * refresh says so in the same place, with the time of the balances still
 * shown. The button stays mounted throughout (aria-disabled while a refresh
 * runs, not disabled), so keyboard focus stays on it.
 */
function RefreshRow({ updatedAt, refreshing, problem, onRefresh }: RefreshRowProps) {
  const t = useTranslations('Portfolio');
  const locale = useLocale();
  const time = formatReadTime(updatedAt, useClock(updatedAt), locale);
  let status = t('updated', { time });
  if (refreshing) status = t('loading');
  else if (problem === 'slow-down') status = t('slowDown');
  else if (problem === 'error') status = t('refreshFailed', { time });

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p role="status" className={`text-sm ${problem === null ? 'text-muted-foreground' : ''}`}>
        {status}
      </p>
      <button
        type="button"
        className={`${SECONDARY_BUTTON} aria-disabled:opacity-60`}
        aria-disabled={refreshing}
        onClick={() => {
          if (!refreshing) onRefresh();
        }}
      >
        {t('refresh')}
      </button>
    </div>
  );
}
