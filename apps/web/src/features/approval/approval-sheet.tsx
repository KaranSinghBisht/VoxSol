'use client';

import type { BalanceDiff } from '@voxsol/spoken-preview';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { AiVoicePlayer } from '@/features/voice/ai-voice-player';
import { chooseSpeakers } from '@/features/voice/speaker';
import { useVoicePlayback } from '@/features/voice/use-voice';
import { useVoiceStatus } from '@/features/voice/voice-status';
import { toWirePreview } from '@/features/voice/wire-preview';
import { CheckedIcon } from '@/ui/icons';
import { CARD_FIELD, GO_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { VoiceLine } from '@/ui/voice-line';
import { betaCapText } from './cap-text';
import { checkFacts } from './check-facts';
import { CheckHero } from './check-hero';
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

/** The sentence when nothing is drawn above it: then it is what the check says largest. */
const SENTENCE_ALONE =
  'text-2xl leading-snug font-semibold lg:text-3xl lg:leading-snug [&:lang(hi)]:leading-normal';

/**
 * The approval sheet, for a send or a swap from the main wallet (the
 * passkey approves) or from the AI allowance (a tap approves): which money
 * it spends, the amount and the person drawn large, the preview sentence
 * with "Hear it", the action's details, its warnings and the beta cap, then
 * Approve and Cancel. Every word on it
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
    <section aria-labelledby={titleId} className={`${CARD_FIELD} gap-6 py-6 lg:px-8 lg:py-8`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={titleId} ref={heading} tabIndex={-1} className="font-semibold outline-none">
          {t('title')}
        </h3>
        <p className="rounded-full bg-muted px-3 py-1 text-sm font-semibold">
          {t(props.from === 'main' ? 'fromMain' : 'fromAllowance')}
        </p>
      </div>
      <WhatChanges preview={props.preview} />
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <CheckedIcon />
        <span className="pt-0.5">{t('checked')}</span>
      </p>
      <div className="check-facts rounded-2xl bg-card p-5">{props.details}</div>
      {props.warnings.length > 0 && <Warnings title={t('warnings')} warnings={props.warnings} />}
      <p className="text-sm text-muted-foreground">{t('cap', { cap })}</p>
      {props.notice !== null && (
        <p role="alert" className="font-medium">
          {props.notice}
        </p>
      )}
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

/** What will change: drawn large when it is a plain payment or swap, then in a sentence to read or hear. */
function WhatChanges({ preview }: { readonly preview: ApprovalSheetProps['preview'] }) {
  const t = useTranslations('Approval');
  const facts = checkFacts(preview.diff);
  return (
    <>
      {facts !== null && <CheckHero facts={facts} />}
      <div className="flex flex-col gap-4">
        <VoiceLine />
        <p className="sr-only">{t('previewLabel')}</p>
        <p className={facts === null ? SENTENCE_ALONE : 'text-lg leading-relaxed'}>
          {preview.text}
        </p>
        <PreviewSpeech preview={preview} />
      </div>
    </>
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
    <div className="flex flex-col gap-3 sm:flex-row">
      <button
        type="button"
        className={`${GO_BUTTON} min-h-16 text-lg aria-disabled:opacity-50 sm:flex-1`}
        aria-disabled={!approvable}
        onClick={() => {
          if (approvable) onApprove();
        }}
      >
        {t(from === 'main' ? 'approve' : 'approveAllowance')}
      </button>
      {onCancel !== null && (
        <button type="button" className={`${SECONDARY_BUTTON} sm:min-h-16`} onClick={onCancel}>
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
    <div role="note" className="rounded-2xl border border-border p-5">
      <p className="font-semibold">{title}</p>
      <ul className="list-disc ps-5">
        {warnings.map((warning) => (
          <li key={warning}>{warning}</li>
        ))}
      </ul>
    </div>
  );
}
