'use client';

import { isAddress, type Address } from '@solana/kit';
import { MAX_COMMAND_LENGTH } from '@voxsol/commands';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { CARD, FIELD, PRIMARY_BUTTON } from '@/ui/styles';
import { AskOutcome, type AskPlace } from './ask-outcome';
import { useAsk } from './use-ask';
import { useAskBook, type AskBook } from './use-ask-book';

const NO_BOOK: AskBook = { contacts: [], names: [], namesReady: false, loading: false };

/**
 * One typed box on the signed-in home. It reads with the same parser as
 * voice and answers a price or a balance from the portfolio already loaded.
 * A payment or a swap is done from here: the AI allowance's checked sheet
 * opens in the card when the allowance can pay, and one tap approves it;
 * otherwise "Pay from my main wallet" hands the words to Send or Swap, which
 * start the check for the passkey. Nothing moves without that tap.
 * Words the rules understand nothing of go to a language model, which can
 * only suggest (use-ask.ts). The card does not look at whether voice is on.
 */
export function AskCard(props: AskPlace) {
  if (!isAddress(props.wallet)) return <AskBox {...props} book={NO_BOOK} />;
  return <AskWithBook {...props} wallet={props.wallet} />;
}

function AskWithBook(props: AskPlace & { readonly wallet: Address }) {
  return <AskBox {...props} book={useAskBook(props.userId, props.wallet)} />;
}

function AskBox({ book, ...place }: AskPlace & { readonly book: AskBook }) {
  const t = useTranslations('Ask');
  const titleId = useId();
  const asking = useAsk(book.names, book.namesReady);
  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="wide text-2xl leading-snug">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      <AskForm text={asking.text} onText={asking.setText} onRead={asking.ask} />
      <p className="text-sm text-muted-foreground">{t('modelNote')}</p>
      <AskOutcome {...place} contacts={book.contacts} loading={book.loading} asking={asking} />
    </section>
  );
}

function AskForm({
  text,
  onText,
  onRead,
}: {
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly onRead: () => void;
}) {
  const t = useTranslations('Ask');
  const inputId = useId();
  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onRead();
      }}
    >
      <label className="sr-only" htmlFor={inputId}>
        {t('title')}
      </label>
      <input
        id={inputId}
        className={`${FIELD} min-w-0`}
        placeholder={t('placeholder')}
        maxLength={MAX_COMMAND_LENGTH}
        autoComplete="off"
        value={text}
        onChange={(event) => {
          onText(event.target.value);
        }}
      />
      <button type="submit" className={PRIMARY_BUTTON}>
        {t('read')}
      </button>
    </form>
  );
}
