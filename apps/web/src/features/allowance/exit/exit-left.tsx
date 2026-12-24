'use client';

import { useLocale, useTranslations } from 'next-intl';
import { TokenLogo } from '@/ui/token-logo';
import { limitSentence, type LimitSentence } from '../limit-words';
import { amountText } from '../spend/amount-text';
import type { SpendLeftLine } from '../spend/left-lines';

type Phrase = ReturnType<typeof useTranslations<'Allowance.limit'>>;

/**
 * What each non-root role may still spend. The exit scan does not read
 * performance samples, so this clock has none. estimateSlotTime then says
 * the refill time is unknown, except when the slot itself is already past
 * the refill. A wall-clock guess would be a lie. Pay and trade stay apart.
 */
export function SpendLeft({
  lines,
  slot,
}: {
  readonly lines: readonly SpendLeftLine[];
  readonly slot: bigint;
}) {
  const t = useTranslations('Allowance.limit');
  const locale = useLocale();
  const clock = {
    currentSlot: slot,
    currentSlotAtMs: 0,
    samples: [],
    samplesAtMs: 0,
    nowMs: 0,
  };
  const roles = [...new Set(lines.map((line) => line.roleId))];
  return (
    <div className="grid gap-5 border-t border-dashed border-border pt-5 sm:grid-cols-2">
      {roles.map((roleId) => {
        const own = lines.filter((line) => line.roleId === roleId);
        const use = own[0]?.use ?? 'trade';
        return (
          <div key={roleId} className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              {t(use === 'pay' ? 'forPayments' : 'forSwaps')}
            </p>
            <ul className="flex flex-col divide-y divide-dashed divide-border">
              {own.map((line) => (
                <li key={line.symbol} className="flex gap-3 py-3 first:pt-0 last:pb-0">
                  <TokenLogo symbol={line.symbol} className="size-8" />
                  <div className="min-w-0">
                    <p>{words(t, limitSentence(line.today, line.symbol, clock), locale)}</p>
                    {line.total !== null && (
                      <p className="text-sm text-muted-foreground">
                        {t('inAll', { amount: amountText(line.total, line.decimals, line.symbol) })}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function words(t: Phrase, item: LimitSentence, locale: string): string {
  const amount = amountText(item.amount.baseUnits, item.amount.decimals, item.amount.symbol);
  switch (item.key) {
    case 'Allowance.limit.reached':
      return t('reached', { amount });
    case 'Allowance.limit.any_moment':
      return t('any_moment', { amount });
    case 'Allowance.limit.estimate':
      return t('estimate', { amount, time: when(item.time.aroundMs, locale) });
    case 'Allowance.limit.unknown':
      return t('unknown', { amount });
    case 'Allowance.limit.no_refill':
      return t('no_refill', { amount });
    case 'Allowance.limit.window_full':
      return t('window_full', { amount });
  }
}

function when(aroundMs: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(aroundMs);
}
