'use client';

import type { Address } from '@solana/kit';
import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { TOKENS } from '@voxsol/intents/tokens';
import { useLocale, useTranslations } from 'next-intl';
import { StatusLine } from '@/features/approval/status-line';
import { useAddressBook } from '@/features/contacts/use-address-book';
import type { SendController } from './send-controller';
import type { WaitingSend } from './send-state';

interface WaitingOfferProps {
  readonly userId: string;
  readonly wallet: Address;
  readonly waiting: WaitingSend;
  readonly controller: SendController;
}

/**
 * A send left waiting before a reload, or in another tab: what it pays and
 * to whom, by the address book verified in this browser, with Review
 * (checked again from scratch, then the approval sheet) or Cancel. A send
 * this browser didn't plan (another device's, or one a hacked server made
 * up), or to a recipient no longer in the book, can only be cancelled.
 */
export function WaitingOffer({ userId, wallet, waiting, controller }: WaitingOfferProps) {
  const t = useTranslations('Send');
  const language = useLocale();
  const { view } = useAddressBook(userId, wallet);
  const cancel = { label: t('cancelWaiting'), run: controller.cancel };
  const book = view.state === 'verified' && view.book.status !== 'unusable' ? view.book : null;
  const entry = book?.entries.find(
    (each) => each.address === waiting.recipient && each.setAside === null,
  );
  const amount = baseUnitsToDecimal(waiting.amount, TOKENS[waiting.token].decimals);
  if (!waiting.plannedHere) {
    const text = t('waitingElsewhere', { amount, token: waiting.token });
    return <StatusLine text={text} actions={[cancel]} />;
  }
  if (entry === undefined) {
    const text = t('waitingUnknown', { amount, token: waiting.token });
    return <StatusLine text={text} actions={[cancel]} />;
  }
  const contact = { name: entry.name, address: entry.address };
  const review = {
    label: t('reviewWaiting'),
    run: () => {
      controller.review(contact, language);
    },
  };
  const text = t('waiting', { amount, token: waiting.token, name: entry.name });
  return <StatusLine text={text} actions={[review, cancel]} />;
}
