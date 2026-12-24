'use client';

import { useTranslations } from 'next-intl';
import { useState, useSyncExternalStore } from 'react';
import { TEXT_BUTTON } from '@/ui/styles';
import { DeletionSheet } from './deletion-sheet';
import { deletionServerSnapshot, deletionSnapshot, subscribeDeletion } from './deletion-store';

/**
 * A quiet row at the end of account safety. It opens the deletion sheet. Gone
 * once a deletion is waiting: the line across the top says so, and undoes it.
 */
export function DeleteAccountRow() {
  const t = useTranslations('Deletion');
  const [open, setOpen] = useState(false);
  const due = useSyncExternalStore(subscribeDeletion, deletionSnapshot, deletionServerSnapshot);
  if (due !== null) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <button
        type="button"
        className={`${TEXT_BUTTON} self-start`}
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('rowTitle')}
      </button>
      {open && (
        <DeletionSheet
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}
