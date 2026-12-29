import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { LanguageSwitch } from '@/i18n/language-switch';
import { HomeLink } from './home-link';
import { SMALL_PRIMARY_BUTTON } from '@/ui/styles';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** The landing page's parts, in the order they come down the page. */
const PARTS = [
  ['how', 'navHow'],
  ['example', 'navExample'],
  ['safe', 'navSafe'],
] as const;

/**
 * The landing page's header, which stays at the top of the window: the
 * name, links down the page on a wide screen, the language, and "Open
 * wallet" (on a phone the first screen carries that button instead). It is
 * clear over the first screen, whose light runs up behind it, and black
 * once the page moves (globals.css).
 */
export async function LandingHeader() {
  const t = await getTranslations('Landing');
  const header = await getTranslations('Header');
  return (
    <header className="on-dark sky-bar sticky top-0 z-30 dark:shadow-none">
      <div className="mx-auto flex w-full max-w-[108rem] flex-wrap items-center gap-x-6 gap-y-2 px-5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 lg:px-10">
        <HomeLink />
        <nav aria-label={t('navLabel')} className="hidden md:block">
          <ul className="flex gap-1 text-sm">
            {PARTS.map(([id, label]) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className={`inline-flex min-h-11 items-center rounded-md px-3 text-muted-foreground hover:text-foreground ${FOCUS}`}
                >
                  {t(label)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <LanguageSwitch />
          <div className="hidden sm:block">
            <Link href="/wallet" className={SMALL_PRIMARY_BUTTON}>
              {header('openWallet')}
            </Link>
          </div>
        </div>
      </div>
    </header>
  );
}
