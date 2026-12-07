'use client';

import { usePrivy } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { RetryNotice } from '@/features/auth/retry-notice';
import { useSigner, type Signer } from '@/features/signing/use-signer';
import { CARD } from '@/ui/styles';
import { AddContactPanel } from './add-contact';
import { ContactList } from './contact-list';
import { useContacts, type ContactsView } from './use-contacts';
import type { ContactView } from './verify-contacts';

/**
 * The address book: the user's contacts, each verified in this browser
 * against the session's wallet, with a way to add and remove them. Says so
 * plainly while the server has no contacts yet.
 */
export function ContactsSection() {
  const { user } = usePrivy();
  const signer = useSigner();
  if (user === null || signer.wallet === null) return null;
  return <AddressBook userId={user.id} wallet={signer.wallet} signer={signer} />;
}

interface AddressBookProps {
  readonly userId: string;
  /** From the Privy session in this browser. */
  readonly wallet: Address;
  readonly signer: Signer;
}

function AddressBook({ userId, wallet, signer }: AddressBookProps) {
  const t = useTranslations('Contacts');
  const titleId = useId();
  const { view, reload, remove } = useContacts(userId, wallet);
  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="text-lg font-semibold">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      <AddressBookBody
        view={view}
        onRetry={reload}
        onRemove={remove}
        add={{ userId, wallet, signer, onSaved: reload }}
      />
    </section>
  );
}

/** The names a new contact may not take: every name shown, usable or not. */
function namesOf(contacts: readonly ContactView[]): string[] {
  return contacts.flatMap((contact) => (contact.name === null ? [] : [contact.name]));
}

interface AddressBookBodyProps {
  readonly view: ContactsView;
  readonly onRetry: () => void;
  readonly onRemove: (id: string) => Promise<boolean>;
  readonly add: AddressBookProps & { readonly onSaved: () => void };
}

function AddressBookBody({ view, onRetry, onRemove, add }: AddressBookBodyProps) {
  const t = useTranslations('Contacts');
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
          onRetry={onRetry}
        />
      );
    case 'ready':
      return (
        <>
          <ContactList contacts={view.contacts} onRemove={onRemove} />
          <AddContactPanel {...add} namesInUse={namesOf(view.contacts)} />
        </>
      );
  }
}
