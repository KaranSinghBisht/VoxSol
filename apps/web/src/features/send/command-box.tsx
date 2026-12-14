'use client';

import type { UnknownReason } from '@voxsol/intents';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { FIELD, SECONDARY_BUTTON } from '@/ui/styles';
import type { SendChoice } from './approval';
import { MAX_COMMAND_LENGTH, readCommand, type PayableContact } from './command';

type Note =
  | { readonly kind: 'unknown'; readonly reason: UnknownReason }
  | { readonly kind: 'filled' | 'not_a_send' | 'cleared' | 'token_amount_needed' };

const NOTE_KEYS = {
  filled: 'commandFilled',
  cleared: 'commandCleared',
  not_a_send: 'commandNotSend',
  token_amount_needed: 'commandTokenAmount',
} as const;

function noteText(
  note: Note,
  t: (key: (typeof NOTE_KEYS)[keyof typeof NOTE_KEYS]) => string,
  reasons: (key: UnknownReason) => string,
): string {
  return note.kind === 'unknown' ? reasons(note.reason) : t(NOTE_KEYS[note.kind]);
}

interface CommandBoxProps {
  readonly contacts: readonly PayableContact[];
  readonly onRead: (choice: SendChoice) => void;
  /** The text the box starts with (a heard command's words), taken once on mount. */
  readonly initialText?: string;
}

/**
 * A typed command, read by the rule-based parser in this browser (no
 * model): "Mummy ko 500 rupaye bhejo" fills the form, as Swap's box does,
 * so the form's own button and the AI allowance's offer under it are the
 * only ways to start. Until 14 Dec 2026 it started a send from the main
 * wallet, and a payment asked for from the allowance went from the main
 * wallet. A command it doesn't fully understand says why in words and
 * leaves the form as it was; nothing is guessed.
 */
export function CommandBox({ contacts, onRead, initialText = '' }: CommandBoxProps) {
  const t = useTranslations('Send');
  const reasons = useTranslations('UnknownReason');
  const id = useId();
  const [text, setText] = useState(initialText);
  const [note, setNote] = useState<Note | null>(null);
  const submit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    const reading = readCommand(text, contacts);
    if (reading.kind === 'send') {
      setNote({ kind: 'filled' });
      onRead(reading.choice);
      return;
    }
    if (reading.kind === 'cancel') setText('');
    if (reading.kind === 'unknown') setNote(reading);
    else setNote({ kind: reading.kind === 'cancel' ? 'cleared' : reading.kind });
  };
  const message = note === null ? null : noteText(note, t, reasons);
  return (
    <form className="flex flex-col gap-2" onSubmit={submit}>
      <label htmlFor={id}>{t('commandLabel')}</label>
      <input
        id={id}
        className={FIELD}
        placeholder={t('commandHint')}
        maxLength={MAX_COMMAND_LENGTH}
        autoComplete="off"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      {message !== null && <p role="status">{message}</p>}
      <button type="submit" className={`${SECONDARY_BUTTON} self-start`}>
        {t('commandRead')}
      </button>
    </form>
  );
}
