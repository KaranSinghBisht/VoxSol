import { getLocale, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/features/home/page-header';
import { loadLegalDocument, type LegalDocumentName } from './document.ts';
import { LegalFooter } from './legal-footer.tsx';
import { RenderBlocks } from './render-blocks.tsx';

/** One legal document, rendered on the server, with the beta draft notice above it. */
export async function LegalPage({ name }: { readonly name: LegalDocumentName }) {
  const [locale, t] = await Promise.all([getLocale(), getTranslations('Legal')]);
  const document = await loadLegalDocument(name, locale);

  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-5 py-8 break-words">
        {/* A bold lead and a thick amber edge: the colour is not the only signal. */}
        <p
          role="note"
          className="rounded-lg border-2 border-l-8 border-amber-600 bg-card p-4 dark:border-amber-400"
        >
          <strong>{t('noticeLead')}</strong> {t('notice')}
        </p>
        <RenderBlocks blocks={document.blocks} tableLabel={t('tableLabel')} />
      </main>
      <div className="mx-auto w-full max-w-2xl px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <LegalFooter />
      </div>
    </div>
  );
}
