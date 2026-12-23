import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { DotField } from '@/ui/dot-field';
import motion from './scene.module.css';

/** Each sentence of the headline is lit while the picture plays its part (scene.module.css). */
const PARTS = [motion.say, motion.hear, motion.then];

/**
 * What VoxSol is: the landing page's headline and what it means, then
 * whatever goes under them (the buttons). Also the dot wave along the
 * panel's foot.
 */
export async function HomeHero({ children }: { readonly children?: ReactNode }) {
  const t = await getTranslations('Home');
  // One short sentence a line: "Say it." / "Hear it." / "Then send."
  const sentences = t('tagline').split(/(?<=[.।])\s+/u);
  return (
    <div className="relative z-10 flex flex-col gap-6 lg:col-start-1 lg:pt-4">
      <h1 className="wide text-[clamp(2.1rem,4.6vw,3.6rem)] leading-[1.08] [&:lang(hi)]:text-[clamp(2.6rem,6vw,4.5rem)] [&:lang(hi)]:leading-[1.2]">
        {sentences.map((sentence, index) => (
          <span key={sentence} className={`block ${PARTS[index] ?? ''}`}>
            {sentence}
          </span>
        ))}
      </h1>
      <p className="max-w-[38ch] text-lg leading-relaxed text-muted-foreground">
        {t('description')}
      </p>
      {children}
    </div>
  );
}

/**
 * The dot wave along the foot of the landing's black panel. On a wide screen
 * it is as tall as the panel's bottom padding, so no dot crosses the words.
 */
export function HeroWave() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-44 lg:h-48"
    >
      <DotField reach={0.85} />
    </div>
  );
}
