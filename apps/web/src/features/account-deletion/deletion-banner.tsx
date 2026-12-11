'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ON_FIELD, TEXT_BUTTON } from '@/ui/styles';
import { formatDeletionDate } from './deletion-date';
import { DELETION_API, erasedAlready, keepDeletion, loadDeletionDate } from './deletion-api';
import {
  deletionServerSnapshot,
  deletionSnapshot,
  finishLoad,
  noteLoadStarted,
  publishDeletion,
  publishDeletionIfCurrent,
  subscribeDeletion,
} from './deletion-store';

/**
 * One tap to keep the account. A slow answer must not clear a newer
 * sign-in's date. Nothing to keep after the date means it was erased: say
 * so, instead of hiding the line as if it had been kept.
 */
function keep(
  due: string,
  setBusy: (next: boolean) => void,
  setGone: (next: boolean) => void,
): Promise<void> {
  const seen = noteLoadStarted();
  setBusy(true);
  return keepDeletion(new AbortController().signal, DELETION_API).then(
    (outcome) => {
      setBusy(false);
      if (outcome.kind !== 'ok') return;
      if (outcome.value === 'nothing_to_keep' && erasedAlready(due, Date.now())) setGone(true);
      else publishDeletionIfCurrent(seen, null);
    },
    () => {
      setBusy(false);
    },
  );
}

/**
 * A line across the top while a deletion is waiting. The date comes from
 * GET /api/me, and from the ask itself when that returns first. Signing out
 * clears it, so the next person does not see it.
 */
export function DeletionBanner({ userId }: { readonly userId: string }) {
  const t = useTranslations('Deletion');
  const locale = useLocale();
  const due = useSyncExternalStore(subscribeDeletion, deletionSnapshot, deletionServerSnapshot);
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const seen = noteLoadStarted();
    void loadDeletionDate(controller.signal, DELETION_API).then((date) => {
      if (date !== undefined) finishLoad(seen, date);
    });
    return () => {
      controller.abort();
      publishDeletion(null);
    };
  }, [userId]);
  if (due === null) return null;
  if (gone) {
    return (
      <div role="status" className={`${ON_FIELD} gap-2 py-3`}>
        <p>{t('alreadyDeleted')}</p>
      </div>
    );
  }
  return (
    <div role="status" className={`${ON_FIELD} gap-2 py-3`}>
      <p>{t('banner', { date: formatDeletionDate(due, locale) })}</p>
      <button
        type="button"
        className={`${TEXT_BUTTON} self-start`}
        disabled={busy}
        onClick={() => {
          if (!busy) void keep(due, setBusy, setGone);
        }}
      >
        {t('keep')}
      </button>
    </div>
  );
}
