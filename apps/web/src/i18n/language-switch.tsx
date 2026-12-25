'use client';

import { useLocale, useTranslations, type Locale } from 'next-intl';
import { Link, usePathname } from './navigation';
import { routing } from './routing';

const LABELS: Record<Locale, { short: string; name: string }> = {
  en: { short: 'EN', name: 'English' },
  hi: { short: 'हिं', name: 'हिन्दी' },
};

/**
 * The switch names Hindi in Hindi. On an English page that word is drawn
 * with the device's own font: two short words are no reason to download one.
 */
const DEVICE_FONT = 'font-[family-name:system-ui,sans-serif]';

export function LanguageSwitch() {
  const current = useLocale();
  const pathname = usePathname();
  const t = useTranslations('LanguageSwitch');

  return (
    <nav aria-label={t('label')}>
      <ul className="flex items-center gap-1 rounded-full border border-border bg-background p-1">
        {routing.locales.map((locale) => (
          <li key={locale}>
            <Link
              href={pathname}
              locale={locale}
              lang={locale}
              hrefLang={locale}
              aria-current={locale === current ? 'true' : undefined}
              className={`inline-flex h-11 min-w-11 items-center justify-center rounded-full px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-[current=true]:bg-primary aria-[current=true]:text-primary-foreground ${locale === current ? '' : DEVICE_FONT}`}
            >
              {LABELS[locale].short}
              <span className="sr-only"> {LABELS[locale].name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
