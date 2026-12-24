'use client';

import { formatTokenAmount } from '@voxsol/spoken-preview';
import { useTranslations } from 'next-intl';
import { TokenLogo } from '@/ui/token-logo';
import { ALLOWANCE_TOKENS } from '../constants';
import type { Capability } from './exit-capabilities';
import type { HoldingLine } from './exit-view';

/** Base units as the sheet writes them. Null when the token is not one of ours, or won't format. */
function written(symbol: HoldingLine['symbol'], baseUnits: bigint): string | null {
  const token = ALLOWANCE_TOKENS.find((item) => item.symbol === symbol);
  if (token === undefined) return null;
  try {
    return formatTokenAmount({ mint: token.mint, baseUnits });
  } catch {
    return null;
  }
}

/** What is in the allowance now, one token a row. */
export function Holdings({ lines }: { readonly lines: readonly HoldingLine[] }) {
  const t = useTranslations('Allowance.exit');
  return (
    <ul className="flex flex-col gap-x-10 gap-y-3 sm:flex-row sm:flex-wrap">
      {lines.map((line) => {
        const amount = written(line.symbol, line.baseUnits);
        if (amount === null) return null;
        return (
          <li key={`${line.symbol}:${String(line.wrapped)}`} className="flex items-center gap-3">
            <TokenLogo symbol={line.symbol} className="size-8" />
            <span className="min-w-0 text-lg font-semibold break-words tabular-nums">
              {line.wrapped ? t('wrappedHolding', { amount }) : amount}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

type Phrase = ReturnType<typeof useTranslations<'Allowance.exit'>>;

function capabilityText(item: Capability, t: Phrase): string | null {
  if (item.kind === 'all') return t('canAll');
  if (item.kind === 'program') return t('canProgram');
  if (item.kind === 'contact') return t('canContact');
  if (item.kind === 'other') return t('canOther');
  if (item.baseUnits === null) return item.symbol === 'SOL' ? t('canSpendSol') : null;
  const amount = written(item.symbol, item.baseUnits);
  return amount === null ? null : t('canSpend', { amount });
}

function capabilityKey(item: Capability): string {
  if (item.kind !== 'spend') return item.kind;
  const amount = item.baseUnits === null ? 'open' : item.baseUnits.toString();
  return `spend:${item.symbol}:${amount}`;
}

/** What a permission this phone did not give may do. */
export function CapabilityList({ items }: { readonly items: readonly Capability[] }) {
  const t = useTranslations('Allowance.exit');
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((item) => {
        const text = capabilityText(item, t);
        if (text === null) return null;
        return <li key={capabilityKey(item)}>{text}</li>;
      })}
    </ul>
  );
}
