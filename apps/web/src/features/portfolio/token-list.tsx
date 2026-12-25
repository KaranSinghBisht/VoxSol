'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { AllowanceIcon } from '@/ui/icons';
import { TokenLogo } from '@/ui/token-logo';
import { formatMoney, type CurrencyCode } from './currencies';
import { formatTokenAmount } from './display';
import type { AllowanceHoldings, DecimalString, Holdings, TokenHolding } from './holdings';
import { TOKENS } from './tokens';

/** Nothing in the wallet and no allowance. One that couldn't be read may hold something. */
export function holdsNothing({ tokens, allowance }: Holdings): boolean {
  return allowance.state === 'none' && tokens.every((token) => token.amount === '0');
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

interface RowProps {
  readonly picture: ReactNode;
  readonly name: string;
  readonly about: string;
  readonly value: number | null;
  readonly currency: CurrencyCode;
  readonly amounts: readonly {
    readonly symbol: TokenHolding['symbol'];
    readonly amount: DecimalString;
  }[];
}

/**
 * One line of the list: what it is, how much of it, what it is worth. On a
 * wide screen the exact amount has a column of its own between the two; on a
 * phone it stands under the value.
 */
function Row({ picture, name, about, value, currency, amounts }: RowProps) {
  const t = useTranslations('Portfolio');
  const locale = useLocale();
  return (
    <li className="flex items-center justify-between gap-4 py-5 lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] lg:gap-8 lg:py-6">
      <div className="flex min-w-0 items-center gap-4">
        {picture}
        <div className="flex min-w-0 flex-col">
          <span className="wide text-lg leading-snug lg:text-2xl">{name}</span>
          <span className="text-sm text-muted-foreground lg:text-base">{about}</span>
        </div>
      </div>
      <div className="flex min-w-0 flex-col items-end text-right lg:contents">
        <span className="text-lg font-semibold tabular-nums lg:order-3 lg:text-right lg:text-2xl">
          {value === null ? t('priceUnavailable') : formatMoney(value, currency, locale)}
        </span>
        <div className="flex min-w-0 flex-col text-sm break-all text-muted-foreground tabular-nums lg:order-2 lg:text-left lg:text-lg">
          {amounts.map(({ symbol, amount }) => (
            <span key={symbol}>
              {formatTokenAmount(amount, symbol, locale)} {symbol}
            </span>
          ))}
        </div>
      </div>
    </li>
  );
}

function TokenRow({
  token,
  currency,
}: {
  readonly token: TokenHolding;
  readonly currency: CurrencyCode;
}) {
  return (
    <Row
      picture={<TokenLogo symbol={token.symbol} className="size-11 lg:size-12" />}
      name={token.symbol}
      about={TOKENS[token.symbol].name}
      value={token.value}
      currency={currency}
      amounts={[token]}
    />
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
  return (
    <Row
      picture={
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground lg:size-12"
        >
          <AllowanceIcon />
        </span>
      }
      name={t('allowance')}
      about={t('allowanceApart')}
      value={allowance.value}
      currency={currency}
      amounts={allowance.tokens}
    />
  );
}
