import { HearExample } from '@/features/hear-example/hear-example';
import { LandingFooter } from '@/features/home/landing-footer';
import { LandingHeader } from '@/features/home/landing-header';
import { LandingHero } from '@/features/home/landing-hero';
import { LandingSections } from '@/features/home/landing-sections';

/**
 * The landing page, the same for everyone: what VoxSol is, how a payment
 * goes, the spoken example, what keeps the money safe, and "Open wallet".
 * The wallet itself is at /wallet.
 */
export default function LandingPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <LandingHeader />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-5 pt-6 lg:px-8 lg:pt-10">
        <LandingHero />
        <LandingSections example={<HearExample />} />
      </main>
      <LandingFooter />
    </div>
  );
}
