import { getLocale, getTranslations } from 'next-intl/server';
import { LanguageSwitch } from '@/i18n/language-switch';
import { Link } from '@/i18n/navigation';
import { loadLegalDocument, type LegalDocumentName } from './document.ts';
import { LegalFooter } from './legal-footer.tsx';
import { LEGAL_LINK } from './legal-link-style.ts';
import { RenderBlocks } from './render-blocks.tsx';

/** One legal document, rendered on the server, with the beta draft notice above it. */
export async function LegalPage({ name }: { readonly name: LegalDocumentName }) {
  const [locale, t] = await Promise.all([getLocale(), getTranslations('Legal')]);
  const document = await loadLegalDocument(name, locale);

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <header className="flex items-center justify-between gap-3">
        <Link href="/" className={LEGAL_LINK}>
          {t('home')}
        </Link>
        <LanguageSwitch />
      </header>
      <main className="flex flex-1 flex-col gap-4 py-8 break-words">
        {/* A bold lead and a thick amber edge: the colour is not the only signal. */}
        <p
          role="note"
          className="rounded-lg border-2 border-l-8 border-amber-600 bg-card p-4 dark:border-amber-400"
        >
          <strong>{t('noticeLead')}</strong> {t('notice')}
        </p>
        <RenderBlocks blocks={document.blocks} tableLabel={t('tableLabel')} />
      </main>
      <LegalFooter />
    </div>
  );
}
