'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { TEXT_BUTTON } from '@/ui/styles';
import { DeletionSheet } from './deletion-sheet';

/** A quiet row at the end of account safety. It opens the deletion sheet. */
export function DeleteAccountRow() {
  const t = useTranslations('Deletion');
  const [open, setOpen] = useState(false);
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
