'use client';

import { usePrivy } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { useFormatter, useTranslations } from 'next-intl';
import { useId } from 'react';
import { RetryNotice } from '@/features/auth/retry-notice';
import { useSigner, type Signer } from '@/features/signing/use-signer';
import { CARD } from '@/ui/styles';
import { AddContactPanel } from './add-contact';
import { ContactList } from './contact-list';
import { useAddressBook } from './use-address-book';
import type { BookChangeOptions } from './use-book-change';
import type { BookState } from './verify-book';

/**
 * The address book: the user's contacts, verified in this browser against
 * the session's wallet, with a way to add and remove them, each a change
 * signed with the passkey. Says so plainly while the server has no contacts
 * yet, when the book can't be trusted, and on a browser that can't verify it.
 */
export function ContactsSection() {
  const t = useTranslations('Contacts');
  const titleId = useId();
  const { user } = usePrivy();
  const signer = useSigner();
  const ready = user !== null && signer.wallet !== null;
  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="wide text-xl leading-snug">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      {signer.status === 'unsupported' ? (
        <p role="alert">{t('cannotVerify')}</p>
      ) : (
        ready && <AddressBook userId={user.id} wallet={signer.wallet} signer={signer} />
      )}
    </section>
  );
}

interface AddressBookProps {
  readonly userId: string;
  /** From the Privy session in this browser. */
  readonly wallet: Address;
  readonly signer: Signer;
}

function AddressBook({ userId, wallet, signer }: AddressBookProps) {
  const t = useTranslations('Contacts');
  const { view, reload, remember } = useAddressBook(userId, wallet);
  const change = { userId, wallet, signer, remember, reload };
  switch (view.state) {
    case 'loading':
      return <p role="status">{t('loading')}</p>;
    case 'not_available':
      return <p role="status">{t('notAvailable')}</p>;
    case 'failed':
      return (
        <RetryNotice
          message={t('failed')}
          retryingMessage={t('loading')}
          retrying={false}
          onRetry={reload}
        />
      );
    case 'verified':
      return <VerifiedBook book={view.book} change={change} />;
  }
}

interface VerifiedBookProps {
  readonly book: BookState;
  readonly change: BookChangeOptions;
}

/** A usable book's contacts and the add panel; an unusable one only says why, as a whole. */
function VerifiedBook({ book, change }: VerifiedBookProps) {
  const t = useTranslations('Contacts');
  const format = useFormatter();
  if (book.status === 'unusable') return <p role="alert">{t(`unusable.${book.reason}`)}</p>;
  const date =
    book.signedAt === null
      ? null
      : format.dateTime(new Date(book.signedAt), { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <>
      <ContactList book={book} change={change} />
      {date !== null && (
        <p className="text-sm text-muted-foreground">
          {t('lastChange', { change: book.change, date })}
        </p>
      )}
      <AddContactPanel book={book} change={change} />
    </>
  );
}
