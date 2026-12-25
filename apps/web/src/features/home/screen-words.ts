import { getTranslations } from 'next-intl/server';
import type { ScreenWords } from '@/features/phone/screen-words';

/** What the landing page's phone shows, in the page's language: the same words the wallet uses. */
export async function phoneScreenWords(): Promise<ScreenWords> {
  const landing = await getTranslations('Landing');
  const example = await getTranslations('HearExample');
  const approval = await getTranslations('Approval');
  const send = await getTranslations('Send');
  return {
    listening: landing('listening'),
    youSay: example('youSay'),
    command: example('command'),
    title: approval('title'),
    sends: send('sendsExactly'),
    to: send('recipient'),
    fee: send('fee'),
    reading: landing('reading'),
    from: approval('fromMain'),
    approve: approval('approve'),
    sent: landing('sent'),
  };
}
