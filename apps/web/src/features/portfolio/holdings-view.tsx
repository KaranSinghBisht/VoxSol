'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, type CSSProperties } from 'react';
import { AllowanceIcon } from '@/ui/icons';
import { TEXT_BUTTON } from '@/ui/styles';
import { TokenLogo } from '@/ui/token-logo';
import { VoiceLine } from '@/ui/voice-line';
import { formatMoney, formatMoneyParts, type CurrencyCode } from './currencies';
import {
  describeChange,
  formatReadTime,
  formatTokenAmount,
  wideEms,
  type ChangeDirection,
} from './display';
import type { AllowanceHoldings, Holdings, TokenHolding } from './holdings';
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

/** Nothing in the wallet and no allowance. One that couldn't be read may hold something. */
function holdsNothing({ tokens, allowance }: Holdings): boolean {
  return allowance.state === 'none' && tokens.every((token) => token.amount === '0');
}

/** The total, the 24-hour change, and when it was last updated. */
export function HoldingsView({
  holdings,
  updatedAt,
  refreshing,
  problem,
  onRefresh,
}: HoldingsViewProps) {
  const t = useTranslations('Portfolio');
  const empty = holdsNothing(holdings);

  return (
    <>
      <TotalValue holdings={holdings} empty={empty} />
      {empty && <p className="text-lg">{t('empty')}</p>}
      <VoiceLine />
      <RefreshRow
        updatedAt={updatedAt}
        refreshing={refreshing}
        problem={problem}
        onRefresh={onRefresh}
      />
    </>
  );
}

/** A row per token, then the AI allowance's, so the rows add up to the total. Nothing when nothing is held. */
export function TokenList({ holdings }: { readonly holdings: Holdings }) {
  if (holdsNothing(holdings)) return null;
  const { tokens, allowance, currency } = holdings;
  return (
    <ul className="flex flex-col divide-y divide-border">
      {tokens.map((token) => (
        <TokenRow key={token.symbol} token={token} currency={currency} />
      ))}
      {allowance.state === 'held' && <AllowanceRow allowance={allowance} currency={currency} />}
    </ul>
  );
}

/**
 * The total, labelled with what it covers, since the server reads only
 * these tokens. When something is held, the 24-hour change or that it is
 * unknown, and why values are missing, when they are.
 */
function TotalValue({ holdings, empty }: { readonly holdings: Holdings; readonly empty: boolean }) {
  const t = useTranslations('Portfolio');
  const { total, currency, change24hPct, partial, pricesUnavailable, allowance } = holdings;

  return (
    <div className="@container flex flex-col gap-1">
      <p className="text-sm text-muted-foreground">
        {t('total')}, {t(allowance.state === 'held' ? 'scopeWithAllowance' : 'scope')}
      </p>
      {total === null ? (
        <p className="text-3xl font-bold">{t('priceUnavailable')}</p>
      ) : (
        <BigMoney value={total} currency={currency} />
      )}
      {!empty && <ChangeLine changePct={change24hPct} />}
      {!empty && pricesUnavailable && <p className="text-sm">{t('pricesUnavailable')}</p>}
      {partial && total !== null && <p className="text-sm">{t('partial')}</p>}
      {allowance.state === 'unavailable' && <p className="text-sm">{t('allowanceUnavailable')}</p>}
    </div>
  );
}

/** The paise or cents, beside the whole rupees or dollars. */
const FRACTION_SIZE = 0.45;

/**
 * The total, as large as its card allows and always on one line, with the
 * paise or cents set smaller; read out whole.
 */
function BigMoney({
  value,
  currency,
}: {
  readonly value: number;
  readonly currency: CurrencyCode;
}) {
  const locale = useLocale();
  const { whole, fraction } = formatMoneyParts(value, currency, locale);
  const ems = wideEms(whole) + wideEms(fraction) * FRACTION_SIZE;
  return (
    <p
      className="wide text-[length:min(3.75rem,calc(100cqw/var(--ems)))] leading-[1.1] whitespace-nowrap"
      style={{ '--ems': ems } as CSSProperties}
    >
      <span className="sr-only">{formatMoney(value, currency, locale)}</span>
      <span aria-hidden="true">
        {whole}
        <span style={{ fontSize: `${String(FRACTION_SIZE)}em` }}>{fraction}</span>
      </span>
    </p>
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
    <p className="font-medium">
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
    <li className="flex items-center justify-between gap-3 py-4">
      <div className="flex min-w-0 items-center gap-3">
        <TokenLogo symbol={token.symbol} />
        <div className="flex flex-col">
          <span className="wide text-base">{token.symbol}</span>
          <span className="text-sm text-muted-foreground">{TOKENS[token.symbol].name}</span>
        </div>
      </div>
      <div className="flex min-w-0 flex-col items-end text-right">
        <span className="text-lg font-semibold tabular-nums">
          {token.value === null
            ? t('priceUnavailable')
            : formatMoney(token.value, currency, locale)}
        </span>
        <span className="text-sm break-all text-muted-foreground tabular-nums">
          {formatTokenAmount(token.amount, token.symbol, locale)} {token.symbol}
        </span>
      </div>
    </li>
  );
}

/** What the AI allowance holds: its value in all, and the exact amount of each token. */
function AllowanceRow({
  allowance,
  currency,
}: {
  readonly allowance: Extract<AllowanceHoldings, { readonly state: 'held' }>;
  readonly currency: CurrencyCode;
}) {
  const t = useTranslations('Portfolio');
  const locale = useLocale();

  return (
    <li className="flex items-start justify-between gap-3 py-4">
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
        >
          <AllowanceIcon />
        </span>
        <div className="flex flex-col">
          <span className="wide text-base">{t('allowance')}</span>
          <span className="text-sm text-muted-foreground">{t('allowanceApart')}</span>
        </div>
      </div>
      <div className="flex min-w-0 flex-col items-end text-right">
        <span className="text-lg font-semibold tabular-nums">
          {allowance.value === null
            ? t('priceUnavailable')
            : formatMoney(allowance.value, currency, locale)}
        </span>
        {allowance.tokens.map(({ symbol, amount }) => (
          <span key={symbol} className="text-sm break-all text-muted-foreground tabular-nums">
            {formatTokenAmount(amount, symbol, locale)} {symbol}
          </span>
        ))}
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
    <div className="flex flex-wrap items-center gap-x-3 [&_button]:text-sm">
      <p role="status" className={`text-sm ${problem === null ? 'text-muted-foreground' : ''}`}>
        {status}
      </p>
      <button
        type="button"
        className={`${TEXT_BUTTON} text-sm aria-disabled:opacity-60`}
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
