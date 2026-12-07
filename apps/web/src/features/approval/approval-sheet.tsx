'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { betaCapText } from './cap-text';
import { SpeakControl } from './speak-control';

export interface ApprovalSheetProps {
  /** The preview this browser wrote from its own check: on screen, and words to speak. */
  readonly preview: { readonly text: string; readonly speech: string };
  /** The action's own rows: for a send, the amount, the recipient, the fee and any deposit. */
  readonly details: ReactNode;
  /** Warnings to read before approving, already in the page's language. */
  readonly warnings: readonly string[];
  /** A line above the buttons: the preview changed, or the last passkey prompt didn't sign. */
  readonly notice: string | null;
  /** What is happening while Approve can't be pressed (a fresh copy, the passkey prompt). */
  readonly busy: string | null;
  readonly onApprove: () => void;
  readonly onCancel: () => void;
}

/**
 * The approval sheet, for any action a passkey approves (a send today, a
 * swap next): the preview sentence with "Hear it", the action's details,
 * its warnings and the beta cap, then Approve and Cancel. Every word on it
 * comes from this browser: the preview from its own simulation, the rest
 * from the message files. Approve must call the signer straight from the
 * tap, so the passkey prompt opens inside it.
 */
export function ApprovalSheet(props: ApprovalSheetProps) {
  const t = useTranslations('Approval');
  const titleId = useId();
  const cap = betaCapText(useLocale());
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-md border border-border p-3"
    >
      <h3 id={titleId} className="font-semibold">
        {t('title')}
      </h3>
      <p className="text-sm text-muted-foreground">{t('previewLabel')}</p>
      <p className="text-lg">{props.preview.text}</p>
      <SpeakControl speech={props.preview.speech} />
      <p className="text-sm text-muted-foreground">{t('checked')}</p>
      {props.details}
      {props.warnings.length > 0 && <Warnings title={t('warnings')} warnings={props.warnings} />}
      <p className="text-sm text-muted-foreground">{t('cap', { cap })}</p>
      {props.notice !== null && <p role="alert">{props.notice}</p>}
      {props.busy !== null && <p role="status">{props.busy}</p>}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={PRIMARY_BUTTON}
          aria-disabled={props.busy !== null}
          onClick={() => {
            if (props.busy === null) props.onApprove();
          }}
        >
          {t('approve')}
        </button>
        <button type="button" className={SECONDARY_BUTTON} onClick={props.onCancel}>
          {t('cancel')}
        </button>
      </div>
    </section>
  );
}

function Warnings({
  title,
  warnings,
}: {
  readonly title: string;
  readonly warnings: readonly string[];
}) {
  return (
    <div role="note">
      <p className="font-medium">{title}</p>
      <ul className="list-disc ps-5">
        {warnings.map((warning) => (
          <li key={warning}>{warning}</li>
        ))}
      </ul>
    </div>
  );
}
