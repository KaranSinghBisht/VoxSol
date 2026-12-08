'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { ActivityItem } from './activity-entry';
import type { ActivityRow } from './activity-view';

/**
 * "N small incoming transfers hidden", shown on a tap: dust from addresses
 * outside the user's contacts, the shape address poisoning takes. Shown,
 * they say where they came from and that a new address is pasted or
 * scanned, never taken from history.
 */
export function HiddenTransfers({ rows }: { readonly rows: readonly ActivityRow[] }) {
  const t = useTranslations('Activity');
  const [shown, setShown] = useState(false);
  const panelId = useId();
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-col gap-3 rounded-md bg-muted p-3">
      <p>{t('hidden.count', { count: rows.length })}</p>
      <button
        type="button"
        className={`${SECONDARY_BUTTON} self-start`}
        aria-expanded={shown}
        aria-controls={panelId}
        onClick={() => {
          setShown((current) => !current);
        }}
      >
        {shown ? t('hidden.hide') : t('hidden.show')}
      </button>
      <div id={panelId} hidden={!shown} className="flex flex-col gap-3">
        <p role="note" className="font-medium">
          {t('hidden.warning')}
        </p>
        <ul className="flex flex-col gap-3">
          {rows.map((row) => (
            <ActivityItem key={row.entry.signature} row={row} />
          ))}
        </ul>
      </div>
    </div>
  );
}
