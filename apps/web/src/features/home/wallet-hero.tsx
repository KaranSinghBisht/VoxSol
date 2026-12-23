import { getTranslations } from 'next-intl/server';

/** Above "Sign in" on the wallet page, for someone not signed in yet. */
export async function WalletHero() {
  const t = await getTranslations('Landing');
  return (
    <div className="relative z-10 flex flex-col gap-4 lg:col-start-1 lg:pt-4">
      <h2 className="wide text-[clamp(2rem,4vw,3rem)] leading-[1.1] [&:lang(hi)]:text-[clamp(2.4rem,5vw,3.6rem)] [&:lang(hi)]:leading-[1.25]">
        {t('walletTitle')}
      </h2>
      <p className="max-w-[38ch] text-lg leading-relaxed text-muted-foreground">
        {t('walletText')}
      </p>
    </div>
  );
}
