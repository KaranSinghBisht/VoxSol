'use client';

import { useTranslations } from 'next-intl';
import { BetaNotice } from './beta-notice';

/** A neutral sentence in place of the sign-in button. No country is named. */
export function RegionNotice() {
  const t = useTranslations('Auth');
  return (
    <div className="flex flex-col gap-3">
      <BetaNotice />
      <p>{t('regionUnavailable')}</p>
    </div>
  );
}
