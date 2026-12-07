'use client';

import { useTranslations } from 'next-intl';
import { LEGAL_LINK } from '@/features/legal/legal-link-style';
import { Link } from '@/i18n/navigation';
import { PRIMARY_BUTTON } from '@/ui/styles';

/** A render failure under a locale: a short message, a retry and a link home, never the bare 500 page. */
export default function LocaleError({ reset }: { readonly reset: () => void }) {
  const t = useTranslations('Legal');
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 px-5">
      <h1 className="text-3xl font-bold tracking-tight">{t('errorTitle')}</h1>
      <p className="text-muted-foreground">{t('errorBody')}</p>
      <button type="button" className={`${PRIMARY_BUTTON} self-start`} onClick={reset}>
        {t('retry')}
      </button>
      <Link href="/" className={LEGAL_LINK}>
        {t('home')}
      </Link>
    </main>
  );
}
