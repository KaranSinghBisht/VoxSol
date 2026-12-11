'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId, useMemo } from 'react';
import { currencyOptions, isSupportedCurrency, type CurrencyCode } from './currencies';

interface CurrencySelectProps {
  readonly value: CurrencyCode;
  readonly onChange: (currency: CurrencyCode) => void;
}

/** The currency picker: each option is the code and its name in the UI's language. */
export function CurrencySelect({ value, onChange }: CurrencySelectProps) {
  const t = useTranslations('Portfolio');
  const locale = useLocale();
  const id = useId();
  const options = useMemo(() => currencyOptions(locale), [locale]);

  return (
    <div className="flex items-center gap-3">
      <label htmlFor={id} className="text-sm text-muted-foreground">
        {t('currency')}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          if (isSupportedCurrency(next)) onChange(next);
        }}
        className="min-h-11 min-w-0 rounded-xl border border-border bg-background px-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {options.map((option) => (
          <option key={option.code} value={option.code}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
