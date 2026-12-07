'use client';

import { shortAddress } from '@voxsol/spoken-preview';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { SECONDARY_BUTTON } from '@/ui/styles';
import type { ContactView } from './verify-contacts';

interface ContactListProps {
  readonly contacts: readonly ContactView[];
  readonly onRemove: (id: string) => Promise<boolean>;
}

/** Every contact: usable ones with their address in short and in full, invalid ones marked. */
export function ContactList({ contacts, onRemove }: ContactListProps) {
  const t = useTranslations('Contacts');
  if (contacts.length === 0) return <p className="text-muted-foreground">{t('empty')}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {contacts.map((contact) => (
        <ContactRow key={contact.id} contact={contact} onRemove={onRemove} />
      ))}
    </ul>
  );
}

interface ContactRowProps {
  readonly contact: ContactView;
  readonly onRemove: (id: string) => Promise<boolean>;
}

/** One contact and its Remove button, which stays mounted (aria-disabled) while it runs. */
function ContactRow({ contact, onRemove }: ContactRowProps) {
  const t = useTranslations('Contacts');
  const [removal, setRemoval] = useState<'idle' | 'removing' | 'failed'>('idle');
  const name = contact.name ?? t('unreadableName');
  const remove = () => {
    if (removal === 'removing') return;
    setRemoval('removing');
    // On success the list reloads without this row.
    void onRemove(contact.id).then((removed) => {
      if (!removed) setRemoval('failed');
    });
  };
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3">
      {contact.status === 'usable' ? (
        <UsableContact contact={contact} />
      ) : (
        <InvalidContact name={name} reason={contact.reason} />
      )}
      <button
        type="button"
        className={`${SECONDARY_BUTTON} self-start aria-disabled:opacity-60`}
        aria-disabled={removal === 'removing'}
        aria-label={t('removeLabel', { name })}
        onClick={remove}
      >
        {removal === 'removing' ? t('removing') : t('remove')}
      </button>
      {removal === 'failed' && <p role="alert">{t('removeFailed')}</p>}
    </li>
  );
}

function UsableContact({
  contact,
}: {
  readonly contact: Extract<ContactView, { status: 'usable' }>;
}) {
  const t = useTranslations('Contacts');
  const format = useFormatter();
  const date = format.dateTime(new Date(contact.signedAt), { dateStyle: 'medium' });
  return (
    <>
      <p className="font-semibold">
        {contact.name}{' '}
        <span className="font-mono font-normal">({shortAddress(contact.address)})</span>
      </p>
      <p className="font-mono text-sm break-all select-all">{contact.address}</p>
      <p className="text-sm text-muted-foreground">{t('signedOn', { date })}</p>
    </>
  );
}

function InvalidContact({
  name,
  reason,
}: {
  readonly name: string;
  readonly reason: 'signature' | 'duplicate';
}) {
  const t = useTranslations('Contacts');
  return (
    <>
      <p className="font-semibold">{name}</p>
      <p role="note">{reason === 'signature' ? t('invalid') : t('duplicate')}</p>
    </>
  );
}
