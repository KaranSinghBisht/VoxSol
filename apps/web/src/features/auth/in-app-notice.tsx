'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { BetaNotice } from './beta-notice';
import { chromeIntentUrl } from './chrome-intent';
import type { InAppBrowser } from './in-app-browser';

type CopyState = 'idle' | 'copied' | 'failed';

interface InAppNoticeProps {
  readonly kind: Exclude<InAppBrowser, 'none'>;
  readonly pageUrl: string | null;
  readonly onContinue: () => void;
}

/**
 * Replaces the sign-in button inside an app's browser. Android gets Chrome's
 * intent link and a copy button. iPhone gets the copy button and the two taps.
 * Continue anyway is always there: this guess can be wrong.
 */
export function InAppNotice({ kind, pageUrl, onContinue }: InAppNoticeProps) {
  const t = useTranslations('Auth');
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const intent = kind === 'android' && pageUrl !== null ? chromeIntentUrl(pageUrl) : null;

  const copy = () => {
    writeClipboard(pageUrl ?? window.location.href, setCopyState);
  };

  return (
    <div className="flex flex-col gap-3">
      <BetaNotice />
      <p>{t('inAppWhy')}</p>
      <p className="text-sm text-muted-foreground">
        {kind === 'android' ? t('inAppAndroid') : t('inAppIos')}
      </p>
      {intent !== null && (
        <a className={`${SECONDARY_BUTTON} self-start`} href={intent}>
          {t('openInChrome')}
        </a>
      )}
      <button type="button" className={`${SECONDARY_BUTTON} self-start`} onClick={copy}>
        {copyState === 'copied' ? t('linkCopied') : t('copyLink')}
      </button>
      {copyState === 'failed' && <p role="alert">{t('copyLinkFailed')}</p>}
      <button
        type="button"
        className="inline-flex min-h-11 items-center self-start text-sm text-muted-foreground underline"
        onClick={onContinue}
      >
        {t('continueAnyway')}
      </button>
    </div>
  );
}

function writeClipboard(text: string, setState: (state: CopyState) => void): void {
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
}
