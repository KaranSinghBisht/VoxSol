import { getLocale, getTranslations } from 'next-intl/server';
import { describeSample } from '@/features/hear-example/sample-preview';
import { CheckScreen, SayScreen, SentScreen } from './walk-screens';
import type { WalkStep } from './walkthrough';

/**
 * The walk-through's three steps and what the phone shows at each, in the
 * page's language. The check's sentence comes from the same preview library
 * the real check uses, for the landing page's example payment.
 */
export async function walkSteps(): Promise<readonly WalkStep[]> {
  const locale = await getLocale();
  const t = await getTranslations('Landing');
  const example = await getTranslations('HearExample');
  const approval = await getTranslations('Approval');
  const send = await getTranslations('Send');
  const say = {
    listening: t('listening'),
    youSay: example('youSay'),
    command: example('command'),
  };
  const check = {
    title: approval('title'),
    from: approval('fromMain'),
    preview: describeSample(locale).text,
    reading: t('reading'),
    sends: send('sendsExactly'),
    to: send('recipient'),
    fee: send('fee'),
    approve: approval('approve'),
  };
  const sent = { sent: t('sent'), note: t('sentNote') };
  return [
    { title: t('step1Title'), text: t('step1'), screen: <SayScreen words={say} /> },
    { title: t('step2Title'), text: t('step2'), screen: <CheckScreen words={check} /> },
    { title: t('step3Title'), text: t('step3'), screen: <SentScreen words={sent} /> },
  ];
}
