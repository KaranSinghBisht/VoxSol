'use client';

import type { Address } from '@solana/kit';
import { useTranslations } from 'next-intl';
import { ActivityItem } from '@/features/activity/activity-entry';
import type { AskPlace } from '@/features/ask/ask-outcome';
import { SendForm } from '@/features/send/send-form';
import { SwapForm } from '@/features/swap/swap-form';
import { VoiceSection } from '@/features/voice/voice-section';
import { CARD } from '@/ui/styles';
import { SAMPLE_ACTIVITY } from './sample-activity';

const NOTHING = () => undefined;
/** The public documentation address the spoken-preview README uses, not anyone's wallet. */
const DOCS_ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' as Address;
const CONTACTS = [
  { name: 'Mummy', address: DOCS_ADDRESS },
  { name: 'Rohit', address: DOCS_ADDRESS },
];

/** Send's form as the app shows it, sending nowhere. */
export function PreviewSend() {
  const t = useTranslations('Send');
  return (
    <section className={`${CARD} max-w-2xl`}>
      <h2 className="wide text-xl leading-snug">{t('title')}</h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      <SendForm contacts={CONTACTS} currency="INR" onSend={NOTHING} />
    </section>
  );
}

/** Swap's form, swapping nothing. */
export function PreviewSwap() {
  const t = useTranslations('Swap');
  return (
    <section className={`${CARD} max-w-2xl`}>
      <h2 className="wide text-xl leading-snug">{t('title')}</h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      <SwapForm filled={null} onSwap={NOTHING} />
    </section>
  );
}

/** Three made-up entries in Activity's own rows. */
export function PreviewActivity() {
  const t = useTranslations('Activity');
  return (
    <section className={`${CARD} max-w-2xl`}>
      <h2 className="wide text-xl leading-snug">{t('title')}</h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      <ul className="flex flex-col gap-4">
        {SAMPLE_ACTIVITY.map((row) => (
          <ActivityItem key={row.entry.at} row={row} />
        ))}
      </ul>
    </section>
  );
}

/** The voice screen. Its button is real: pressing it asks for the microphone. */
export function PreviewVoice({ place }: { readonly place: AskPlace }) {
  return (
    <div className="max-w-2xl">
      <VoiceSection state="ready" place={place} />
    </div>
  );
}
