'use client';

import { isAddress, type Address } from '@solana/kit';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { AskOutcome, type AskPlace } from './ask-outcome';
import { useAsk } from './use-ask';
import { useAskBook } from './use-ask-book';

/**
 * Words heard by voice, taken exactly as if they had been typed in Ask: the
 * rules first, the model when they understand nothing, its question, and
 * then the same checked sheet to approve with a tap or a passkey. Voice
 * never approves anything.
 */
export function AskHeard({ said, ...place }: AskPlace & { readonly said: string }) {
  if (!isAddress(place.wallet)) return null;
  return <HeardWithBook {...place} wallet={place.wallet} said={said} />;
}

function HeardWithBook({
  said,
  ...place
}: AskPlace & { readonly wallet: Address; readonly said: string }) {
  const t = useTranslations('Ask');
  const book = useAskBook(place.userId, place.wallet);
  const asking = useAsk(book.names, book.namesReady);
  const { start } = asking;
  // Once, when the contacts are ready or can't be: a name needs them.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || book.loading) return;
    started.current = true;
    start(said);
  });
  if (book.loading) return <p role="status">{t('thinking')}</p>;
  return <AskOutcome {...place} contacts={book.contacts} loading={false} asking={asking} />;
}
