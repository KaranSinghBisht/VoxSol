import { useTranslations } from 'next-intl';
import { HeroWave } from '@/features/home/hero-wave';
import { PageHeader } from '@/features/home/page-header';
import { Link } from '@/i18n/navigation';
import { RibbedLight } from '@/ui/ribbed-light/ribbed-light';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';

/** A page that isn't there: the site's own header, what happened, and two ways on. */
export default function NotFound() {
  const t = useTranslations('NotFound');
  const landing = useTranslations('Landing');

  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-5 py-6 lg:px-8 lg:py-10">
        <div className="on-dark lit relative flex flex-1 flex-col items-start gap-5 overflow-hidden rounded-2xl px-5 pt-10 pb-56 lg:px-12 lg:pt-16">
          <RibbedLight low={0.72} />
          <h1 className="wide relative text-[clamp(2rem,4vw,3rem)] leading-[1.1]">{t('title')}</h1>
          <p className="relative text-lg text-muted-foreground">{t('body')}</p>
          <div className="relative flex w-full flex-wrap gap-3">
            <Link href="/wallet" className={`${PRIMARY_BUTTON} w-full sm:w-auto`}>
              {landing('openWallet')}
            </Link>
            <Link href="/" className={`${SECONDARY_BUTTON} w-full sm:w-auto`}>
              {t('home')}
            </Link>
          </div>
          <HeroWave />
        </div>
      </main>
    </div>
  );
}
