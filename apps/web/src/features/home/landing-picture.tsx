import { getTranslations } from 'next-intl/server';
import { HeroScene } from './hero-scene';
import { HeroWave } from './home-hero';

/** The right half of the landing's first screen: the picture, standing on the dot wave. */
export async function LandingPicture() {
  const approval = await getTranslations('Approval');
  const example = await getTranslations('HearExample');
  const send = await getTranslations('Send');
  const landing = await getTranslations('Landing');
  return (
    <>
      <HeroWave />
      <div className="relative z-10 mx-auto -mb-2 w-full max-w-[26rem] lg:-mb-40 lg:max-w-[28rem]">
        <HeroScene
          words={{
            title: approval('title'),
            approve: approval('approveAllowance'),
            youSay: example('youSay'),
            command: example('command'),
            sends: send('sendsExactly'),
            fee: send('fee'),
            sent: landing('sent'),
          }}
        />
      </div>
    </>
  );
}
