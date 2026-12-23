'use client';

import { shortAddress } from '@voxsol/spoken-preview';
import { useTranslations } from 'next-intl';
import { PrivyGuide } from '@/features/auth/privy-guide';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { ChangeStatus } from './change-status';
import type { RemoveState } from './remove-contact-flow';
import type { UsableBook } from './use-add-contact';
import type { BookChangeOptions } from './use-book-change';
import { useRemoveContact, type RemoveContact } from './use-remove-contact';
import type { BookEntry } from './verify-book';

interface ContactListProps {
  readonly book: UsableBook;
  readonly change: BookChangeOptions;
}

/** Every contact of a verified book, each with its address in short and in full, and Remove. */
export function ContactList({ book, change }: ContactListProps) {
  const t = useTranslations('Contacts');
  const removal = useRemoveContact({ ...change, book });
  if (book.entries.length === 0) return <p className="text-muted-foreground">{t('empty')}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {book.entries.map((entry) => (
        <ContactRow
          key={`${entry.name}\t${entry.address}`}
          entry={entry}
          removal={removal}
          signerStatus={change.signer.status}
        />
      ))}
    </ul>
  );
}

function isThisEntry(state: RemoveState, entry: BookEntry): boolean {
  if (state.phase === 'idle') return false;
  return state.entry.name === entry.name && state.entry.address === entry.address;
}

interface ContactRowProps {
  readonly entry: BookEntry;
  readonly removal: RemoveContact;
  readonly signerStatus: BookChangeOptions['signer']['status'];
}

function ContactRow({ entry, removal, signerStatus }: ContactRowProps) {
  const t = useTranslations('Contacts');
  const mine = isThisEntry(removal.state, entry);
  return (
    <li className="flex gap-4 border-t border-dashed border-border pt-4">
      <span
        aria-hidden="true"
        className="wide flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
      >
        {Array.from(entry.name)[0]?.toUpperCase()}
      </span>
      <div className="flex min-w-0 flex-col gap-2">
        <p className="font-semibold">
          {entry.name}{' '}
          <span className="font-mono font-normal">({shortAddress(entry.address)})</span>
        </p>
        <p className="font-mono text-sm break-all select-all">{entry.address}</p>
        {entry.setAside !== null && <p role="note">{t(`setAside.${entry.setAside}`)}</p>}
        {mine ? (
          <RemoveConfirmation entry={entry} removal={removal} signerStatus={signerStatus} />
        ) : (
          <button
            type="button"
            className={`${SECONDARY_BUTTON} self-start`}
            aria-label={t('removeLabel', { name: entry.name })}
            onClick={() => {
              removal.dispatch({ type: 'ask', entry });
            }}
          >
            {t('remove')}
          </button>
        )}
      </div>
    </li>
  );
}

/** "Remove {name}?" with the passkey button, which signs the removal as a change to the book. */
function RemoveConfirmation({ entry, removal, signerStatus }: ContactRowProps) {
  const t = useTranslations('Contacts');
  const { state } = removal;
  const busy = state.phase !== 'confirming' || state.prepared === null;
  return (
    <div className="flex flex-col gap-2">
      <p>{t('removeConfirm', { name: entry.name, short: shortAddress(entry.address) })}</p>
      <PrivyGuide screen="approve">
        {(describedBy) => (
          <button
            type="button"
            className={`${PRIMARY_BUTTON} self-start aria-disabled:opacity-60`}
            aria-disabled={busy || signerStatus !== 'ready'}
            aria-describedby={describedBy}
            onClick={removal.confirm}
          >
            {t('removeSave')}
          </button>
        )}
      </PrivyGuide>
      <button
        type="button"
        className={`${SECONDARY_BUTTON} self-start aria-disabled:opacity-60`}
        aria-disabled={state.phase !== 'confirming'}
        onClick={() => {
          removal.dispatch({ type: 'cancel' });
        }}
      >
        {t('cancel')}
      </button>
      <ChangeStatus
        phase={state.phase === 'idle' ? 'confirming' : state.phase}
        problem={state.phase === 'confirming' ? state.problem : null}
        prepared={state.phase === 'confirming' && state.prepared !== null}
        signerStatus={signerStatus}
      />
    </div>
  );
}
