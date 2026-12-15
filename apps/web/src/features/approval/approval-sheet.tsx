'use client';

import type { BalanceDiff } from '@voxsol/spoken-preview';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { AiVoicePlayer } from '@/features/voice/ai-voice-player';
import { chooseSpeakers } from '@/features/voice/speaker';
import { useVoicePlayback } from '@/features/voice/use-voice';
import { useVoiceStatus } from '@/features/voice/voice-status';
import { toWirePreview } from '@/features/voice/wire-preview';
import { ON_FIELD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { VoiceLine } from '@/ui/voice-line';
import { betaCapText } from './cap-text';
import { SpeakControl } from './speak-control';

export interface ApprovalSheetProps {
  /** The preview this browser wrote from its own check: on screen, and words to speak. */
  readonly preview: {
    readonly text: string;
    readonly speech: string;
    readonly diff: BalanceDiff;
  };
  /**
   * Which money this spends: the main wallet (approved with the passkey) or
   * the AI allowance (approved with a tap, signed by this device's key).
   * Said at the top, so the two can't be mistaken for each other.
   */
  readonly from: 'main' | 'allowance';
  /** The action's own rows: for a send, the amount, the recipient, the fee and any deposit. */
  readonly details: ReactNode;
  /** Warnings to read before approving, already in the page's language. */
  readonly warnings: readonly string[];
  /** A line above the buttons: the preview changed, or the last passkey prompt didn't sign. */
  readonly notice: string | null;
  /** What is happening while Approve can't be pressed (a fresh copy, the passkey prompt). */
  readonly busy: string | null;
  /** False for a moment after the amounts change, so a tap meant for the old ones can't approve. */
  readonly canApprove: boolean;
  readonly onApprove: () => void;
  /** Null while there is nothing to cancel here, such as with the passkey prompt open. */
  readonly onCancel: (() => void) | null;
}

/**
 * The approval sheet, for a send or a swap from the main wallet (the
 * passkey approves) or from the AI allowance (a tap approves): which money
 * it spends, the preview sentence with "Hear it", the action's details,
 * its warnings and the beta cap, then Approve and Cancel. Every word on it
 * comes from this browser: the preview from its own simulation, the rest
 * from the message files. Approve must call the signer straight from the
 * tap, so the passkey prompt opens inside it. Focus moves to the sheet's
 * heading when it opens, so a screen reader starts from the preview.
 */
export function ApprovalSheet(props: ApprovalSheetProps) {
  const t = useTranslations('Approval');
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const cap = betaCapText(useLocale());
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const approvable = props.busy === null && props.canApprove;
  return (
    <section aria-labelledby={titleId} className={`${ON_FIELD} gap-4 pt-5 pb-6`}>
      <h3 id={titleId} ref={heading} tabIndex={-1} className="text-lg font-semibold outline-none">
        {t('title')}
      </h3>
      <p className="self-start rounded-full border border-current px-3 py-1 text-sm font-semibold">
        {t(props.from === 'main' ? 'fromMain' : 'fromAllowance')}
      </p>
      <div>
        <VoiceLine />
        <p className="sr-only">{t('previewLabel')}</p>
        <p className="text-2xl leading-snug font-semibold [&:lang(hi)]:leading-normal">
          {props.preview.text}
        </p>
      </div>
      <PreviewSpeech preview={props.preview} />
      <p className="text-sm text-muted-foreground">{t('checked')}</p>
      {props.details}
      {props.warnings.length > 0 && <Warnings title={t('warnings')} warnings={props.warnings} />}
      <p className="text-sm text-muted-foreground">{t('cap', { cap })}</p>
      {props.notice !== null && <p role="alert">{props.notice}</p>}
      {props.busy !== null && <p role="status">{props.busy}</p>}
      <SheetButtons
        from={props.from}
        approvable={approvable}
        onApprove={props.onApprove}
        onCancel={props.onCancel}
      />
    </section>
  );
}

function SheetButtons({
  from,
  approvable,
  onApprove,
  onCancel,
}: {
  readonly from: ApprovalSheetProps['from'];
  readonly approvable: boolean;
  readonly onApprove: () => void;
  readonly onCancel: (() => void) | null;
}) {
  const t = useTranslations('Approval');
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        className={`${PRIMARY_BUTTON} min-h-14 text-lg aria-disabled:opacity-60`}
        aria-disabled={!approvable}
        onClick={() => {
          if (approvable) onApprove();
        }}
      >
        {t(from === 'main' ? 'approve' : 'approveAllowance')}
      </button>
      {onCancel !== null && (
        <button type="button" className={SECONDARY_BUTTON} onClick={onCancel}>
          {t('cancel')}
        </button>
      )}
    </div>
  );
}

/**
 * How the preview is read out: VoxSol's AI voice only while the server
 * says voice is ready; the browser's own voice whenever it is not, and
 * below the AI voice once the AI voice cannot speak. Each speaks only on
 * its own tap.
 */
function PreviewSpeech({ preview }: { readonly preview: ApprovalSheetProps['preview'] }) {
  const status = useVoiceStatus();
  const locale = useLocale();
  const playback = useVoicePlayback(toWirePreview(preview.diff), locale);
  const choice = chooseSpeakers(status, {
    state: playback.state,
    hasAudio: playback.start !== null,
  });
  return (
    <div className="flex flex-col gap-2">
      {(choice === 'ai' || choice === 'both') && <AiVoicePlayer playback={playback} />}
      {(choice === 'browser' || choice === 'both') && <SpeakControl speech={preview.speech} />}
    </div>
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
