import { useTranslations } from 'next-intl';
import { LanguageSwitch } from '@/i18n/language-switch';
import { Link } from '@/i18n/navigation';
import { SMALL_PRIMARY_BUTTON } from '@/ui/styles';
import { HomeLink } from './home-link';

/**
 * The bar over a page that is neither the landing page nor the wallet, such
 * as the terms: the name, back to the landing page, the language, and "Open
 * wallet" where there is room for it.
 */
export function PageHeader() {
  const t = useTranslations('Landing');
  return (
    <header className="border-b border-border">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 lg:px-8">
        <HomeLink />
        <div className="flex items-center gap-3">
          <LanguageSwitch />
          <div className="hidden sm:block">
            <Link href="/wallet" className={SMALL_PRIMARY_BUTTON}>
              {t('openWallet')}
            </Link>
          </div>
        </div>
      </div>
    </header>
  );
}
