'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId, useMemo } from 'react';
import { Select } from '@/ui/select/select';
import { currencyOptions, type CurrencyCode } from './currencies';

interface CurrencySelectProps {
  readonly value: CurrencyCode;
  readonly onChange: (currency: CurrencyCode) => void;
}

/** The currency picker: each option is the code and its name in the UI's language. */
export function CurrencySelect({ value, onChange }: CurrencySelectProps) {
  const t = useTranslations('Portfolio');
  const locale = useLocale();
  const id = useId();
  const options = useMemo(
    () => currencyOptions(locale).map((each) => ({ value: each.code, label: each.label })),
    [locale],
  );

  return (
    <div className="flex min-w-0 items-center gap-3">
      <label htmlFor={id} className="sr-only">
        {t('currency')}
      </label>
      <Select
        id={id}
        label={t('currency')}
        look="pill"
        align="end"
        value={value}
        options={options}
        onChange={onChange}
      />
    </div>
  );
}
