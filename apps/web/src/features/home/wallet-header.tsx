import { LanguageSwitch } from '@/i18n/language-switch';
import { PAGE_WIDTH } from '@/ui/styles';
import { HomeLink } from './home-link';

/**
 * The bar over the wallet: the name, back to the landing page, and the
 * language. Black, so it runs on into the sections and the balance below it.
 */
export function WalletHeader() {
  return (
    <header className="on-dark dark:shadow-none">
      <div
        className={`${PAGE_WIDTH} flex items-center justify-between pt-[max(0.75rem,env(safe-area-inset-top))] pb-3`}
      >
        <h1>
          <HomeLink />
        </h1>
        <LanguageSwitch />
      </div>
    </header>
  );
}
