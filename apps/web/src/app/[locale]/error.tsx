'use client';

import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { LEGAL_LINK } from '@/features/legal/legal-link-style';
import { Link } from '@/i18n/navigation';
import { reportBrowserError, reportsFromBrowser } from '@/observability/browser/browser-reporter';
import { PRIMARY_BUTTON } from '@/ui/styles';

interface LocaleErrorProps {
  readonly error: unknown;
  readonly reset: () => void;
}

/**
 * A render failure under a locale: a short message, a retry and a link home,
 * never the bare 500 page. The error is reported once reporting is on (an
 * error a boundary catches never reaches the global handlers) and never
 * shown, since its message could quote anything.
 */
export default function LocaleError({ error, reset }: LocaleErrorProps) {
  const t = useTranslations('Error');
  useEffect(() => {
    if (reportsFromBrowser(error)) reportBrowserError(error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 px-5">
      <h1 className="text-3xl font-bold tracking-tight">{t('title')}</h1>
      <p className="text-muted-foreground">{t('body')}</p>
      <button type="button" className={`${PRIMARY_BUTTON} self-start`} onClick={reset}>
        {t('retry')}
      </button>
      <Link href="/" className={LEGAL_LINK}>
        {t('home')}
      </Link>
    </main>
  );
}
