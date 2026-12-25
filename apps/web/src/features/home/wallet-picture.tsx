import { getLocale } from 'next-intl/server';
import { DotField } from '@/ui/dot-field';

/**
 * Beside "Sign in": the landing page's own phone as a still picture, standing
 * in the dot wave. The turning one stays on the landing page, so the wallet
 * never waits for it.
 */
export async function WalletPicture() {
  const locale = await getLocale();
  return (
    <>
      {/* Lower than the landing's: the terms a person agrees to stand just above it. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-28">
        <DotField reach={0.85} />
      </div>
      {/* A picture this size is served as it is: no image service is needed. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/phone/hero-${locale}.webp`}
        alt=""
        width={740}
        height={1000}
        draggable={false}
        className="pointer-events-none relative z-10 mx-auto -mb-28 h-[30rem] w-full object-contain lg:-mb-10 lg:h-[min(50rem,calc(100svh-6rem))]"
      />
    </>
  );
}
