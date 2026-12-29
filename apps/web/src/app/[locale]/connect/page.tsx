import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { readPrivyPublicEnv } from '@/features/auth/public-env';
import { LegalFooter } from '@/features/legal/legal-footer';
import { ConnectPage, PAGE_ERRORS, type PageError } from '@/features/mcp/consent/connect-page';
import { PageHeader } from '@/features/home/page-header';
import { PageWords } from '@/i18n/page-words';

/** One of the fixed reasons, or null: whatever else the query says is never shown. */
function pageError(value: string | string[] | undefined): PageError | null {
  if (typeof value !== 'string') return null;
  return PAGE_ERRORS.find((error) => error === value) ?? null;
}

/**
 * The consent page for connecting Claude (features/mcp/README.md). Like
 * every page it is never framed (the CSP's frame-ancestors 'none' and
 * X-Frame-Options: DENY, from proxy.ts and next.config.ts). It exists only
 * while MCP_ENABLED is 1; otherwise it is the ordinary not-found page.
 */
export default async function ConnectRoute({ searchParams }: PageProps<'/[locale]/connect'>) {
  if (process.env.MCP_ENABLED !== '1') notFound();
  const privy = readPrivyPublicEnv(process.env);
  if (privy === null) notFound();
  const t = await getTranslations('Connect');
  const error = pageError((await searchParams).error);

  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-5 py-12">
        <p className="sr-only">{t('pageLabel')}</p>
        <PageWords names={['Auth', 'Connect']}>
          <ConnectPage appId={privy.appId} clientId={privy.clientId} error={error} />
        </PageWords>
      </main>
      <div className="mx-auto w-full max-w-md px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <LegalFooter />
      </div>
    </div>
  );
}
