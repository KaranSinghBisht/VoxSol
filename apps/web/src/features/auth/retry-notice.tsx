'use client';

import { useTranslations } from 'next-intl';
import { SECONDARY_BUTTON } from '@/ui/styles';

interface RetryNoticeProps {
  /** The alert, such as "Couldn't reach VoxSol". */
  readonly message: string;
  /** The status while the retry runs. */
  readonly retryingMessage: string;
  readonly retrying: boolean;
  readonly onRetry: () => void;
}

/**
 * A failure and its "Try again" button. The button stays mounted while the
 * retry runs (aria-disabled rather than disabled or removed), so keyboard
 * focus stays on it instead of falling back to the page.
 */
export function RetryNotice({ message, retryingMessage, retrying, onRetry }: RetryNoticeProps) {
  const t = useTranslations('Auth');
  return (
    <div className="flex flex-wrap items-center gap-3">
      {retrying ? <p role="status">{retryingMessage}</p> : <p role="alert">{message}</p>}
      <button
        type="button"
        className={`${SECONDARY_BUTTON} aria-disabled:opacity-60`}
        aria-disabled={retrying}
        onClick={() => {
          if (!retrying) onRetry();
        }}
      >
        {t('retry')}
      </button>
    </div>
  );
}
