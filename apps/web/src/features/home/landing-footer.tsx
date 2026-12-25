import { getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { LegalFooter } from '@/features/legal/legal-footer';
import { COUNTRY_HEADER } from '@/features/onboarding/served-region';
import { PhoneSlot } from '@/features/phone/phone-slot';
import { Link } from '@/i18n/navigation';
import { FLAG_COUNTRIES, countryOf } from '@/theme/flag-colours';
import { DotField } from '@/ui/dot-field';
import { RibbedLight } from '@/ui/ribbed-light/ribbed-light';
import { PRIMARY_BUTTON } from '@/ui/styles';
import { FlagPicker } from './flag-picker';
import { WIDTH } from './landing-hero';
import { HEADING } from './landing-how';

const SOURCE_CODE = 'https://github.com/KaranSinghBisht/VoxSol';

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
    <div className="on-dark lit relative mt-16 overflow-hidden dark:shadow-none lg:mt-24">
      <RibbedLight low={0.4} />
      <div className={`${WIDTH} relative flex flex-col gap-12 pt-20 lg:pt-10`}>
        <section
          aria-labelledby="landing-close"
          data-phone-cue="rest"
          data-in="rest"
          className="grid lg:min-h-[46rem] lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]"
        >
          {/* Over the phone, which on a small screen comes up from under the button. */}
          <div className="relative z-[21] flex flex-col items-start justify-center gap-6">
            <h2 id="landing-close" className={`${HEADING} max-w-[12ch] [&:lang(hi)]:max-w-[16ch]`}>
              {t('closeTitle')}
            </h2>
            <p className="max-w-[40ch] text-lg leading-relaxed text-muted-foreground lg:text-xl lg:leading-relaxed">
              {t('closeText')}
            </p>
            <Link href="/wallet" className={`${PRIMARY_BUTTON} min-h-14 px-7 text-lg`}>
              {t('openWallet')}
            </Link>
          </div>
          <PhoneSlot
            name="rest"
            still={`hero-${locale}`}
            className="h-[30rem] lg:my-auto lg:h-[42rem]"
          />
        </section>
        <FlagPicker
          text={t('flagText')}
          house={t('flagHouse')}
          detected={detected}
          countries={namedCountries(locale)}
        />
        <SourceLink text={t('sourceCode')} />
        <LegalFooter />
      </div>
      <div aria-hidden="true" className="mt-6 h-48 lg:h-64">
        <DotField reach={0.95} />
      </div>
    </div>
  );
}

function SourceLink({ text }: { readonly text: string }) {
  return (
    <p>
      <a
        href={SOURCE_CODE}
        className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {text}
      </a>
    </p>
  );
}
