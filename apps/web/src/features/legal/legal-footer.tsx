import { getTranslations } from 'next-intl/server';
import { SUPPORT_EMAIL, supportLink } from '@/features/auth/support-email';
import { Link } from '@/i18n/navigation';
import { LEGAL_LINK } from './legal-link-style.ts';

/** On the home page and the legal pages: the three documents, one risk line, and who to write to. */
export async function LegalFooter() {
  const t = await getTranslations('Footer');
  return (
    <footer className="flex flex-col gap-3 border-t border-border pt-4 text-sm text-muted-foreground">
      <nav aria-label={t('label')}>
        <ul className="flex flex-wrap gap-x-5 gap-y-1">
          <li>
            <Link href="/terms" className={`${LEGAL_LINK} inline-block min-w-6 py-2`}>
              {t('terms')}
            </Link>
          </li>
          <li>
            <Link href="/privacy" className={`${LEGAL_LINK} inline-block py-2`}>
              {t('privacy')}
            </Link>
          </li>
          <li>
            <Link href="/disclaimer" className={`${LEGAL_LINK} inline-block py-2`}>
              {t('disclaimer')}
            </Link>
          </li>
        </ul>
      </nav>
      <p>{t('risk')}</p>
      <p>{t.rich('operator', { email: SUPPORT_EMAIL, link: supportLink })}</p>
    </footer>
  );
}
