import { getLocale } from 'next-intl/server';

/**
 * Beside "Sign in": the landing page's own phone as a still picture. The
 * turning one stays on the landing page, so the wallet never waits for it.
 */
export async function WalletPicture() {
  const locale = await getLocale();
  return (
    // A picture this size is served as it is: no image service is needed.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/phone/hero-${locale}.webp`}
      alt=""
      width={740}
      height={1000}
      draggable={false}
      className="pointer-events-none relative z-10 mx-auto -mb-28 h-[30rem] w-full object-contain lg:-mb-10 lg:h-[min(50rem,calc(100svh-6rem))]"
    />
  );
}
