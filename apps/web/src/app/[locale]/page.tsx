import { getTranslations } from 'next-intl/server';
import { HomeAccount } from '@/features/auth/home-account';
import { readPrivyPublicEnv } from '@/features/auth/public-env';
import { readSolanaRpcUrls } from '@/features/chain/endpoints';
import { HearExample } from '@/features/hear-example/hear-example';
import { LegalFooter } from '@/features/legal/legal-footer';
import { LanguageSwitch } from '@/i18n/language-switch';

export default async function HomePage() {
  const t = await getTranslations('Home');
  // Per request, like the layout, which shows the setup notice instead of
  // this page when the IDs are missing.
  const privy = readPrivyPublicEnv(process.env);
  // Per request too, like the policy proxy.ts sends: the browser's own Solana RPC.
  const rpcUrls = readSolanaRpcUrls(process.env);

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <header className="flex justify-end">
        <LanguageSwitch />
      </header>
      <main className="flex flex-1 flex-col justify-center gap-4 py-12">
        <h1 className="text-5xl font-bold tracking-tight">VoxSol</h1>
        <p className="text-2xl font-semibold">{t('tagline')}</p>
        <p className="text-lg text-muted-foreground">{t('description')}</p>
        {/* Signed out: "Sign in", then the spoken example. Signed in: balances, the wallet with receive and sign-out, then safety. */}
        {privy && (
          <HomeAccount
            appId={privy.appId}
            clientId={privy.clientId}
            rpcUrls={rpcUrls}
            signedOutContent={<HearExample />}
          />
        )}
      </main>
      <LegalFooter />
    </div>
  );
}
