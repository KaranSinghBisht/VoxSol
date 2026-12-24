import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { MovingPart } from './moving-part';
import motion from './scene.module.css';
import { SpotScene, type Spot } from './spot-scene';
import { walkSteps } from './walk-steps';
import { Walkthrough } from './walkthrough';

const PROMISES = [
  ['safe1', 'key'],
  ['safe2', 'limit'],
  ['safe3', 'fee'],
] as const satisfies readonly (readonly [string, Spot])[];

const HEADING = 'wide max-w-[22ch] text-2xl leading-tight lg:text-[2.1rem]';

/** A dashed card with its drawing in a dashed frame on top, then its words. */
function SpotCard({ spot, children }: { readonly spot: Spot; readonly children: ReactNode }) {
  return (
    <li
      className={`flex flex-col gap-5 rounded-xl border border-dashed border-border bg-card/60 p-4 transition-colors hover:border-foreground ${motion.card ?? ''}`}
    >
      <div className="flex justify-center rounded-lg border border-dashed border-border px-4 py-6">
        <SpotScene spot={spot} />
      </div>
      <div className="flex flex-col gap-2 px-1 pb-2">{children}</div>
    </li>
  );
}

/**
 * The rest of the landing page, under the first screen: a payment played
 * step by step on a phone, the spoken example, then what keeps the money
 * safe.
 */
export async function LandingSections({ example }: { readonly example: ReactNode }) {
  const t = await getTranslations('Landing');
  const hear = await getTranslations('HearExample');
  return (
    <>
      <section
        id="how"
        aria-labelledby="landing-how"
        className="flex scroll-mt-24 flex-col gap-8 pt-8 lg:gap-4 lg:pt-14"
      >
        <h2 id="landing-how" className={HEADING}>
          {t('howTitle')}
        </h2>
        <MovingPart>
          <Walkthrough steps={await walkSteps()} label={t('stepsLabel')} note={hear('label')} />
        </MovingPart>
      </section>
      {example}
      <section
        id="safe"
        aria-labelledby="landing-safe"
        className="flex scroll-mt-24 flex-col gap-8 pt-6 lg:pt-10"
      >
        <h2 id="landing-safe" className={HEADING}>
          {t('safeTitle')}
        </h2>
        <MovingPart>
          <ul className="grid gap-5 md:grid-cols-3">
            {PROMISES.map(([promise, spot]) => (
              <SpotCard key={promise} spot={spot}>
                <h3 className="text-lg font-semibold">{t(`${promise}Title`)}</h3>
                <p className="text-muted-foreground">{t(promise)}</p>
              </SpotCard>
            ))}
          </ul>
        </MovingPart>
      </section>
    </>
  );
}
