import { getLocale } from 'next-intl/server';
import { headers } from 'next/headers';
import { HomeAccount } from '@/features/auth/home-account';
import { inAppBrowserOf } from '@/features/auth/in-app-browser';
import { pageUrlOf } from '@/features/auth/page-url';
import { readPrivyPublicEnv } from '@/features/auth/public-env';
import { COUNTRY_HEADER, REGION_HEADER, regionDecision } from '@/features/onboarding/served-region';
import { readSolanaRpcUrls } from '@/features/chain/endpoints';
import { WalletHeader } from '@/features/home/wallet-header';
import { WalletHero } from '@/features/home/wallet-hero';
import { WalletPicture } from '@/features/home/wallet-picture';
import { LegalFooter } from '@/features/legal/legal-footer';
import { PageWords } from '@/i18n/page-words';
import { PAGE_WIDTH } from '@/ui/styles';

/** The wallet: "Sign in" for someone who hasn't, and the account for someone who has. */
export default async function WalletPage() {
  const locale = await getLocale();
  const headerList = await headers();
  // Per request, like the layout, which shows the setup notice instead of
  // this page when the IDs are missing.
  const privy = readPrivyPublicEnv(process.env);
  const inApp = {
    kind: inAppBrowserOf(headerList.get('user-agent')),
    pageUrl: pageUrlOf(
      headerList.get('x-forwarded-host') ?? headerList.get('host'),
      headerList.get('x-forwarded-proto'),
      locale,
      '/wallet',
    ),
  };
  const regionAllowed =
    regionDecision(headerList.get(COUNTRY_HEADER), headerList.get(REGION_HEADER)) === 'allowed';
  // Per request too, like the policy proxy.ts sends: the browser's own Solana RPC.
  const rpcUrls = readSolanaRpcUrls(process.env);

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <WalletHeader />
      {/* Bottom room for the phone's section bar, only while it shows. */}
      <main
        className={`${PAGE_WIDTH} flex flex-1 flex-col gap-8 pt-8 pb-6 has-[[data-section-bar]]:pb-28 lg:has-[[data-section-bar]]:pb-6`}
      >
        {/*
         * Signed out: "Sign in" on a black panel. Signed in: the sections and
         * the home cards. A screen tall, so the legal lines start under the
         * window and do not jump while the account loads above them.
         */}
        <div className="flex min-h-[calc(100dvh-6.5rem)] flex-col gap-8">
          {privy && (
            <PageWords names={['Auth', 'Legal', 'PrivyGuide']}>
              <HomeAccount
                appId={privy.appId}
                clientId={privy.clientId}
                rpcUrls={rpcUrls}
                inApp={inApp}
                regionAllowed={regionAllowed}
                hero={<WalletHero />}
                signedOutContent={<WalletPicture />}
              />
            </PageWords>
          )}
        </div>
        <LegalFooter />
      </main>
    </div>
  );
}
