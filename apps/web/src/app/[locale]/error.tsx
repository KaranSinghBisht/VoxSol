'use client';

import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { PageHeader } from '@/features/home/page-header';
import { Link } from '@/i18n/navigation';
import { reportBrowserError, reportsFromBrowser } from '@/observability/browser/browser-reporter';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';

interface LocaleErrorProps {
  readonly error: unknown;
  /** Asks the server for the page again: `reset` would only draw the same failed answer. */
  readonly retry: () => void;
}

/**
 * A render failure under a locale: a short message, a retry and a link home,
 * never the bare 500 page. The error is reported once reporting is on (an
 * error a boundary catches never reaches the global handlers) and never
 * shown, since its message could quote anything.
 */
export default function LocaleError({ error, retry }: LocaleErrorProps) {
  const t = useTranslations('Error');
  useEffect(() => {
    if (reportsFromBrowser(error)) reportBrowserError(error);
  }, [error]);

  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-start gap-5 px-5 py-12 lg:px-8 lg:py-20">
        <h1 className="wide text-[clamp(2rem,4vw,3rem)] leading-[1.1]">{t('title')}</h1>
        <p className="text-lg text-muted-foreground">{t('body')}</p>
        <div className="flex w-full flex-wrap gap-3">
          <button type="button" className={`${PRIMARY_BUTTON} w-full sm:w-auto`} onClick={retry}>
            {t('retry')}
          </button>
          <Link href="/" className={`${SECONDARY_BUTTON} w-full sm:w-auto`}>
            {t('home')}
          </Link>
        </div>
      </main>
    </div>
  );
}
