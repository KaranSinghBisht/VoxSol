'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ON_FIELD, TEXT_BUTTON } from '@/ui/styles';
import { formatDeletionDate } from './deletion-date';
import { bannerAfterKeep, DELETION_API, keepDeletion, loadDeletionDate } from './deletion-api';
import {
  deletionServerSnapshot,
  deletionSnapshot,
  finishLoad,
  noteLoadStarted,
  publishDeletion,
  publishDeletionIfCurrent,
  subscribeDeletion,
} from './deletion-store';

type Keeping = 'idle' | 'busy' | 'failed' | 'gone';

/**
 * One tap to keep the account. A slow answer must not clear a newer
 * sign-in's date. When the server says this row was just made, the account
 * is already gone: say so, instead of hiding the line as if it had been
 * kept. An answer that never came is said too: the deletion may still stand.
 */
function keep(setKeeping: (next: Keeping) => void): Promise<void> {
  const seen = noteLoadStarted();
  setKeeping('busy');
  return keepDeletion(new AbortController().signal, DELETION_API).then(
    (outcome) => {
      if (outcome.kind !== 'ok') {
        setKeeping('failed');
        return;
      }
      const gone = bannerAfterKeep(outcome.value) === 'gone';
      setKeeping(gone ? 'gone' : 'idle');
      if (!gone) publishDeletionIfCurrent(seen, null);
    },
    () => {
      setKeeping('failed');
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
  const [keeping, setKeeping] = useState<Keeping>('idle');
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
  if (keeping === 'gone') {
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
        disabled={keeping === 'busy'}
        onClick={() => {
          if (keeping !== 'busy') void keep(setKeeping);
        }}
      >
        {t('keep')}
      </button>
      {keeping === 'failed' && <p>{t('failed')}</p>}
    </div>
  );
}
