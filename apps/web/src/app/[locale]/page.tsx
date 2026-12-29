import { HearExample } from '@/features/hear-example/hear-example';
import { LandingFooter } from '@/features/home/landing-footer';
import { LandingHeader } from '@/features/home/landing-header';
import { LandingHero } from '@/features/home/landing-hero';
import { LandingHow } from '@/features/home/landing-how';
import { LandingSafe } from '@/features/home/landing-safe';
import { phoneScreenWords } from '@/features/home/screen-words';
import { PhoneStage } from '@/features/phone/phone-stage';
import { PageWords } from '@/i18n/page-words';

/**
 * The landing page, the same for everyone: what VoxSol is, how a payment
 * goes, the spoken example, what keeps the money safe, and "Open wallet".
 * One 3D phone goes down the page with the reader. The wallet itself is at
 * /wallet.
 */
export default async function LandingPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <LandingHeader />
      <PhoneStage words={await phoneScreenWords()}>
        <main>
          <LandingHero />
          <LandingHow />
          <PageWords names={['HearExample']}>
            <HearExample />
          </PageWords>
          <LandingSafe />
        </main>
        <LandingFooter />
      </PhoneStage>
    </div>
  );
}
