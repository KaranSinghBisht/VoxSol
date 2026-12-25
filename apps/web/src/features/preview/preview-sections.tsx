'use client';

import type { Address } from '@solana/kit';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ActivityItem } from '@/features/activity/activity-entry';
import type { AskPlace } from '@/features/ask/ask-outcome';
import { SendForm } from '@/features/send/send-form';
import { SwapForm } from '@/features/swap/swap-form';
import { VoiceSection } from '@/features/voice/voice-section';
import { PageSection } from '@/ui/page-section';
import { SAMPLE_ACTIVITY } from './sample-activity';

const NOTHING = () => undefined;
/** The public documentation address the spoken-preview README uses, not anyone's wallet. */
const DOCS_ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' as Address;
const CONTACTS = [
  { name: 'Mummy', address: DOCS_ADDRESS },
  { name: 'Rohit', address: DOCS_ADDRESS },
];

/** Send's form as the app shows it, sending nowhere. */
export function PreviewSend({ children }: { readonly children: ReactNode }) {
  const t = useTranslations('Send');
  return (
    <PageSection titleId="preview-section" title={t('title')} intro={t('intro')}>
      <SendForm contacts={CONTACTS} currency="INR" onSend={NOTHING} />
      {children}
    </PageSection>
  );
}

/** Swap's form, swapping nothing. */
export function PreviewSwap({ children }: { readonly children: ReactNode }) {
  const t = useTranslations('Swap');
  return (
    <PageSection titleId="preview-section" title={t('title')} intro={t('intro')}>
      <SwapForm filled={null} onSwap={NOTHING} />
      {children}
    </PageSection>
  );
}

/** Three made-up entries in Activity's own rows. */
export function PreviewActivity() {
  const t = useTranslations('Activity');
  return (
    <PageSection titleId="preview-section" title={t('title')} intro={t('intro')}>
      <ul className="flex flex-col gap-4">
        {SAMPLE_ACTIVITY.map((row) => (
          <ActivityItem key={row.entry.at} row={row} />
        ))}
      </ul>
    </PageSection>
  );
}

/** The voice screen. Its button is real: pressing it asks for the microphone. */
export function PreviewVoice({ place }: { readonly place: AskPlace }) {
  return <VoiceSection state="ready" place={place} />;
}
