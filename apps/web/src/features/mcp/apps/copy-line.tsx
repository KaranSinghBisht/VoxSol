'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { SECONDARY_BUTTON } from '@/ui/styles';

const COPIED_FOR_MS = 2000;

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * A labelled line of text, selectable whole, with a copy button that says when
 * copying failed. The button is named with its label, "Copy Connector address":
 * a screen reader meets two of them.
 */
export function CopyLine({ label, text }: { readonly label: string; readonly text: string }) {
  const t = useTranslations('ConnectedApps');
  const id = useId();
  const buttonId = useId();
  const [state, setState] = useState<CopyState>('idle');

  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => {
      setState('idle');
    }, COPIED_FOR_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [state]);

  const copy = () => {
    setState('idle');
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => {
          setState('copied');
        },
        () => {
          setState('failed');
        },
      );
  };

  return (
    <div className="flex flex-col gap-2">
      <p id={id} className="text-sm font-medium">
        {label}
      </p>
      <code aria-labelledby={id} className="font-mono text-sm break-all select-all">
        {text}
      </code>
      <button
        id={buttonId}
        type="button"
        aria-labelledby={`${buttonId} ${id}`}
        className={`${SECONDARY_BUTTON} self-start`}
        onClick={copy}
      >
        {state === 'copied' ? t('copied') : t('copy')}
      </button>
      {state === 'failed' && <p role="alert">{t('copyFailed')}</p>}
    </div>
  );
}
