import { getLocale, getTranslations } from 'next-intl/server';
import { PhoneSlot } from '@/features/phone/phone-slot';
import { Link } from '@/i18n/navigation';
import { DotField } from '@/ui/dot-field';
import { RibbedLight } from '@/ui/ribbed-light/ribbed-light';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import motion from './landing.module.css';

/** The page's width, shared by every part of the landing page. */
export const WIDTH = 'mx-auto w-full max-w-[108rem] px-5 lg:px-10';

/**
 * Pulls the first screen up behind the bar, which is 4.875rem high, and a
 * little past the top of the page: no strip of the page's own colour may
 * show above it if the bar grows. Its words start where they did.
 */
const BEHIND_BAR =
  '-mt-[calc(6rem+env(safe-area-inset-top))] pt-[calc(6rem+env(safe-area-inset-top))]';

/**
 * The landing page's first screen, the same for everyone, signed in or
 * not: the headline as large as the window allows, "Open wallet", and the
 * phone playing a payment as it rises out of the dot wave. No account code
 * loads here.
 */
export async function LandingHero() {
  const t = await getTranslations('Landing');
  const locale = await getLocale();
  return (
    <section
      data-phone-cue="hero"
      data-in="hero"
      className={`on-dark lit relative overflow-hidden dark:shadow-none ${BEHIND_BAR}`}
    >
      <RibbedLight low={0.845} />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-44 lg:h-52"
      >
        <DotField reach={0.85} />
      </div>
      <div
        className={`${WIDTH} relative grid grid-cols-[minmax(0,1fr)] gap-4 pt-10 lg:min-h-[calc(100svh-4.875rem)] lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:pt-0`}
      >
        <HeroWords />
        <PhoneSlot
          name="hero"
          still={`hero-${locale}`}
          className="-mb-20 h-[34rem] group-data-[phone=off]/phone:mb-0 lg:mt-4 lg:-mb-6 lg:h-[min(54rem,calc(100svh-5rem))]"
        >
          <HeroStill src={`/phone/hero-${locale}.webp`} />
          <TurnHint text={t('dragHint')} />
        </PhoneSlot>
      </div>
    </section>
  );
}

/**
 * The phone as a picture, there with the first words. The real one takes
 * its place exactly: the stage fits its phone to a slot by the same rule
 * (stage.ts), and the picture has a margin of 4% for what leans over it.
 */
function HeroStill({ src }: { readonly src: string }) {
  return (
    // A picture this size is served as it is: no image service is needed.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      width={740}
      height={1000}
      fetchPriority="high"
      draggable={false}
      className="pointer-events-none absolute inset-0 size-full scale-[1.08] object-contain transition-opacity duration-500 group-data-[phone=on]/phone:opacity-0"
    />
  );
}

/** Says the phone can be turned, once it is the real one. */
function TurnHint({ text }: { readonly text: string }) {
  return (
    <p
      aria-hidden="true"
      className="absolute end-full bottom-64 flex w-max items-center gap-2 text-xs text-foreground opacity-0 transition-opacity delay-700 duration-700 group-data-[phone=on]/phone:opacity-100 max-lg:hidden"
    >
      <svg viewBox="0 0 24 14" className="h-3.5 w-6 fill-none stroke-current stroke-[1.5]">
        <path d="M2 4c3.5 6.5 16.5 6.5 20 0M2 4v4.5M2 4h4.5M22 4v4.5M22 4h-4.5" />
      </svg>
      {text}
    </p>
  );
}

async function HeroWords() {
  const t = await getTranslations('Landing');
  const home = await getTranslations('Home');
  const example = await getTranslations('HearExample');
  // One short sentence a line: "Say it." / "Hear it." / "Then send."
  const sentences = home('tagline').split(/(?<=[.।])\s+/u);
  return (
    <div className="flex flex-col justify-center gap-7 lg:pt-6 lg:pb-44">
      <h1 className="wide text-[clamp(2.7rem,11.4vw,4.5rem)] leading-[1.02] tracking-[-0.045em] lg:text-[clamp(4rem,min(7.7vw,15svh),8.4rem)] [&:lang(hi)]:text-[clamp(3.2rem,14vw,5.5rem)] [&:lang(hi)]:leading-[1.34] [&:lang(hi)]:tracking-normal lg:[&:lang(hi)]:text-[clamp(4rem,min(7.4vw,12svh),7.5rem)]">
        {sentences.map((sentence, index) => (
          <span
            key={sentence}
            data-sentence={index}
            className={`block w-max max-w-full leading-[inherit] ${motion.sentence ?? ''}`}
          >
            {sentence}
          </span>
        ))}
      </h1>
      <p className="max-w-[36ch] text-lg leading-relaxed text-muted-foreground lg:text-xl lg:leading-relaxed">
        {home('description')}
      </p>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-3">
          <Link
            href="/wallet"
            className={`${PRIMARY_BUTTON} min-h-14 w-full px-7 text-lg sm:w-auto`}
          >
            {t('openWallet')}
          </Link>
          <a
            href="#example"
            className={`${SECONDARY_BUTTON} min-h-14 w-full px-6 text-lg sm:w-auto`}
          >
            {example('title')}
          </a>
        </div>
        <p className="text-sm text-muted-foreground">{t('beta')}</p>
      </div>
    </div>
  );
}
