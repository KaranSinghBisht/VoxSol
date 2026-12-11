'use client';

import { useTranslations } from 'next-intl';
import type { SendChoice } from '@/features/send/approval';
import type { AmountUnit } from '@/features/send/form-choice';
import type { SendDraft } from '@/features/send/send-form';
import type { SwapChoice } from '@/features/swap/approval';
import { askFromSend, askFromSwap, sendChoiceOf, swapChoiceOf } from './ask-choice';
import type { InboxContextValue } from './inbox-context';
import { useInbox } from './inbox-provider';
import type { Settlement } from './review-link';
import { noteFor, requestIdToSend } from './session';

export interface SendAsk {
  readonly generation: number;
  readonly filled: SendChoice | null;
  readonly pinnedUnit: AmountUnit | null;
  readonly note: string | null;
  readonly onEdit: (draft: SendDraft) => void;
  readonly onMissingContact: () => void;
  readonly requestIdFor: (choice: SendChoice) => string | undefined;
  readonly onSettled: (settlement: Settlement) => void;
}

export interface SwapAsk {
  readonly generation: number;
  readonly filled: SwapChoice | null;
  readonly pinnedUnit: SwapChoice['amount']['unit'] | null;
  readonly note: string | null;
  readonly onEdit: (choice: SwapChoice) => void;
  readonly requestIdFor: (choice: SwapChoice) => string | undefined;
  readonly onSettled: (settlement: Settlement) => void;
}

/** The send form's prefill, or null when this user has nothing to restore. */
export function useSendAsk(): SendAsk | null {
  const inbox = useInbox();
  const t = useTranslations('AgentRequests');
  if (inbox === null || inbox.userId === null) return null;
  return sendAskOf(inbox, inbox.userId, t);
}

/** The swap form's prefill, or null when this user has nothing to restore. */
export function useSwapAsk(): SwapAsk | null {
  const inbox = useInbox();
  const t = useTranslations('AgentRequests');
  if (inbox === null || inbox.userId === null) return null;
  return swapAskOf(inbox, inbox.userId, t);
}

function sendAskOf(
  inbox: InboxContextValue,
  userId: string,
  t: (key: NoteKeyOf) => string,
): SendAsk | null {
  const draft = inbox.session.send;
  const key = noteFor(inbox.session, userId, 'send');
  if (draft === null && key === null) return null;
  const fields = draft?.fields.kind === 'send' ? draft.fields : null;
  return {
    generation: draft?.generation ?? 0,
    filled: fields === null ? null : sendChoiceOf(fields),
    pinnedUnit: draft?.pinnedUnit ?? null,
    note: key === null ? null : t(key),
    onEdit: (next) => {
      editSend(inbox, next);
    },
    onMissingContact: () => {
      inbox.apply({ type: 'missing-contact' });
    },
    requestIdFor: (choice) => requestIdOf(inbox, userId, askFromSend(sendDraft(choice))),
    onSettled: (settlement) => {
      inbox.apply({ type: 'settle', settlement });
    },
  };
}

function swapAskOf(
  inbox: InboxContextValue,
  userId: string,
  t: (key: NoteKeyOf) => string,
): SwapAsk | null {
  const draft = inbox.session.swap;
  const key = noteFor(inbox.session, userId, 'swap');
  if (draft === null && key === null) return null;
  const fields = draft?.fields.kind === 'swap' ? draft.fields : null;
  return {
    generation: draft?.generation ?? 0,
    filled: fields === null ? null : swapChoiceOf(fields),
    pinnedUnit: draft?.pinnedUnit ?? null,
    note: key === null ? null : t(key),
    onEdit: (choice) => {
      inbox.apply({ type: 'edit', fields: askFromSwap(choice) });
    },
    requestIdFor: (choice) => requestIdOf(inbox, userId, askFromSwap(choice)),
    onSettled: (settlement) => {
      inbox.apply({ type: 'settle', settlement });
    },
  };
}

type NoteKeyOf = NonNullable<ReturnType<typeof noteFor>>;

function editSend(inbox: InboxContextValue, draft: SendDraft): void {
  const fields = askFromSend(draft);
  if (fields !== null) inbox.apply({ type: 'edit', fields });
}

function requestIdOf(
  inbox: InboxContextValue,
  userId: string,
  fields: ReturnType<typeof askFromSend>,
): string | undefined {
  if (fields === null) return undefined;
  return requestIdToSend(inbox.latestSession(), userId, fields) ?? undefined;
}

function sendDraft(choice: SendChoice): SendDraft {
  return {
    contact: choice.contact,
    token: choice.token,
    value: choice.amount.value,
    unit: choice.amount.unit,
  };
}
