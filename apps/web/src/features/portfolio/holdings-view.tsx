'use client';

import { useLocale, useTranslations } from 'next-intl';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { formatMoney, type CurrencyCode } from './currencies';
import { describeChange, formatTokenAmount, type ChangeDirection } from './display';
import type { Holdings, TokenHolding } from './holdings';
import { TOKENS } from './tokens';

/** A sign before the words, for a reader who scans rather than reads. Screen readers skip it. */
const CHANGE_SIGNS: Record<Exclude<ChangeDirection, 'flat'>, string> = { up: '▲', down: '▼' };

interface HoldingsViewProps {
  readonly holdings: Holdings;
  readonly updatedAt: number;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}

/** The total, the 24-hour change, a row per token, and when it was last updated. */
export function HoldingsView({ holdings, updatedAt, refreshing, onRefresh }: HoldingsViewProps) {
  const t = useTranslations('Portfolio');
  const empty = holdings.tokens.every((token) => token.amount === '0');

  return (
    <>
      <TotalValue holdings={holdings} />
      {empty ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {holdings.tokens.map((token) => (
            <TokenRow key={token.symbol} token={token} currency={holdings.currency} />
          ))}
        </ul>
      )}
      <RefreshRow updatedAt={updatedAt} refreshing={refreshing} onRefresh={onRefresh} />
    </>
  );
}

function TotalValue({ holdings }: { readonly holdings: Holdings }) {
  const t = useTranslations('Portfolio');
  const locale = useLocale();
  const { total, currency, change24hPct, partial } = holdings;

  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-muted-foreground">{t('total')}</p>
      {total === null ? (
        <p className="text-2xl font-semibold">{t('priceUnavailable')}</p>
      ) : (
        <p className="text-4xl font-bold tracking-tight tabular-nums">
          {formatMoney(total, currency, locale)}
        </p>
      )}
      {change24hPct !== null && <ChangeLine changePct={change24hPct} />}
      {partial && total !== null && <p className="text-sm">{t('partial')}</p>}
    </div>
  );
}

function ChangeLine({ changePct }: { readonly changePct: number }) {
  const t = useTranslations('Portfolio');
  const locale = useLocale();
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

interface RefreshRowProps {
  readonly updatedAt: number;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}

/**
 * "Updated" and the refresh button. The time is the browser's own clock and
 * zone, since it says when this screen last heard from the server. The
 * button stays mounted while a refresh runs (aria-disabled, not disabled),
 * so keyboard focus stays on it.
 */
function RefreshRow({ updatedAt, refreshing, onRefresh }: RefreshRowProps) {
  const t = useTranslations('Portfolio');
  const locale = useLocale();
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(updatedAt);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p role="status" className="text-sm text-muted-foreground">
        {refreshing ? t('loading') : t('updated', { time })}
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
