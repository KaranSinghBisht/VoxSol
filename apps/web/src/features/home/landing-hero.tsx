import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { HomeHero } from './home-hero';
import { LandingPicture } from './landing-picture';
import { MovingPart } from './moving-part';

/** The black first screen: what VoxSol is on the left, the picture on the right, dots along the foot. */
const FIRST_SCREEN =
  'on-dark lit relative grid gap-10 overflow-hidden rounded-2xl px-5 pt-10 pb-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start lg:gap-x-12 lg:px-12 lg:pt-16 lg:pb-48';

/**
 * The landing page's first screen, the same for everyone, signed in or
 * not: the headline, "Open wallet" and the spoken example's link, and the
 * picture of a check. No account code loads here.
 */
export async function LandingHero() {
  const t = await getTranslations('Landing');
  const example = await getTranslations('HearExample');
  return (
    <MovingPart className={FIRST_SCREEN}>
      <HomeHero>
        <div className="flex flex-col gap-4 pt-2">
          <div className="flex flex-wrap gap-3">
            <Link
              href="/wallet"
              className={`${PRIMARY_BUTTON} min-h-14 w-full px-7 text-lg sm:w-auto`}
            >
              {t('openWallet')}
            </Link>
            <a
              href="#example"
              className={`${SECONDARY_BUTTON} min-h-14 w-full px-6 text-lg sm:w-auto`}
            >
              {example('title')}
            </a>
          </div>
          <p className="text-sm text-muted-foreground">{t('beta')}</p>
        </div>
      </HomeHero>
      <div className="lg:col-start-2 lg:row-start-1">
        <LandingPicture />
      </div>
    </MovingPart>
  );
}
