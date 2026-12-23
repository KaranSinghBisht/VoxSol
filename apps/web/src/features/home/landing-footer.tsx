import { getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { LegalFooter } from '@/features/legal/legal-footer';
import { COUNTRY_HEADER } from '@/features/onboarding/served-region';
import { Link } from '@/i18n/navigation';
import { FLAG_COUNTRIES, countryOf } from '@/theme/flag-colours';
import { DotField } from '@/ui/dot-field';
import { PRIMARY_BUTTON } from '@/ui/styles';
import { FlagPicker } from './flag-picker';

/** Every country with colours of its own, named in `locale` and sorted by that name. */
function namedCountries(locale: string): readonly (readonly [string, string])[] {
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  return FLAG_COUNTRIES.map((code) => [code, names.of(code) ?? code] as const).sort((a, b) =>
    a[1].localeCompare(b[1], locale),
  );
}

/**
 * The foot of the landing page: a black band across the whole window with a
 * stepped top edge. It holds the way in, the country colours to try, the
 * legal lines, and the dot wave along the bottom.
 */
export async function LandingFooter() {
  const t = await getTranslations('Landing');
  const locale = await getLocale();
  const country = countryOf((await headers()).get(COUNTRY_HEADER));
  const detected = country !== null && FLAG_COUNTRIES.includes(country) ? country : null;
  return (
    <div className="on-dark notch mt-16 lg:mt-24">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-12 px-5 pt-24 lg:px-8 lg:pt-32">
        <section aria-labelledby="landing-close" className="flex flex-col items-start gap-5">
          <h2
            id="landing-close"
            className="wide max-w-[18ch] text-3xl leading-tight lg:text-[2.75rem]"
          >
            {t('closeTitle')}
          </h2>
          <p className="max-w-[44ch] text-lg text-muted-foreground">{t('closeText')}</p>
          <Link href="/wallet" className={`${PRIMARY_BUTTON} min-h-14 px-7 text-lg`}>
            {t('openWallet')}
          </Link>
        </section>
        <FlagPicker
          text={t('flagText')}
          house={t('flagHouse')}
          detected={detected}
          countries={namedCountries(locale)}
        />
        <LegalFooter />
      </div>
      <div aria-hidden="true" className="mt-6 h-48 lg:h-64">
        <DotField reach={0.95} />
      </div>
    </div>
  );
}
