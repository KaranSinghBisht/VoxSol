'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { SECONDARY_BUTTON } from './button-styles';

const COPIED_FOR_MS = 2000;

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * The full address, which a tap selects whole, and a copy button. A failed
 * copy says so, because pasting an older clipboard into a withdrawal form
 * sends funds to the wrong place.
 */
export function WalletAddress({ address }: { readonly address: string }) {
  const t = useTranslations('Auth');
  const copy = useCopy(address);

  return (
    <div className="flex flex-col gap-3">
      <p className="font-mono text-base break-all select-all">{address}</p>
      <button type="button" className={`${SECONDARY_BUTTON} self-start`} onClick={copy.run}>
        {copy.state === 'copied' ? t('copied') : t('copyAddress')}
      </button>
      <span role="status" className="sr-only">
        {copy.state === 'copied' ? t('copied') : ''}
      </span>
      {copy.state === 'failed' && <p role="alert">{t('copyFailed')}</p>}
    </div>
  );
}

function useCopy(text: string): { readonly state: CopyState; readonly run: () => void } {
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

  const run = () => {
    // Back to idle first, so a second failure in a row re-inserts the alert
    // and screen readers announce it again.
    setState('idle');
    // Starting from a resolved promise turns a missing Clipboard API (plain
    // http, some in-app browsers) into a rejection, handled below.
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

  return { state, run };
}
