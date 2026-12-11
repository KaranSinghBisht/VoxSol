'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { addressEnds } from './address-ends';

/**
 * How to withdraw onto this address. Closed until tapped. No exchange is
 * named, and nothing here links off the site.
 */
export function ExchangeSteps({ address }: { readonly address: string }) {
  const t = useTranslations('Receive');
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const ends = addressEnds(address);

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className="inline-flex min-h-11 items-center self-start text-left text-sm font-medium underline"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        {t('exchangeTitle')}
      </button>
      {open && (
        <ol id={panelId} className="flex list-decimal flex-col gap-2 pl-5 text-sm">
          <li>{t('exchangeWithdraw')}</li>
          <li>{t('exchangeNetwork')}</li>
          <li>
            {ends === null
              ? t('exchangeCheckWhole')
              : t('exchangeCheck', { first: ends.first, last: ends.last })}
          </li>
          <li>{t('exchangeTest')}</li>
          <li>{t('exchangeSol')}</li>
          <li>{t('exchangeWait')}</li>
          <li>{t('exchangeFinal')}</li>
        </ol>
      )}
    </div>
  );
}
