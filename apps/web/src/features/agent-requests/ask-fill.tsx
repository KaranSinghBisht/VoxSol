'use client';

import { useTranslations } from 'next-intl';
import type { ClaimHold } from '@/features/allowance/claim-hold';
import type { SendChoice } from '@/features/send/approval';
import type { AmountUnit } from '@/features/send/form-choice';
import type { SendDraft } from '@/features/send/send-form';
import type { SwapChoice } from '@/features/swap/approval';
import { askFromSend, askFromSwap, sendChoiceOf, swapChoiceOf } from './ask-choice';
import type { InboxContextValue } from './inbox-context';
import { useInbox } from './inbox-provider';
import { claimSettlement } from './plan-settlement';
import type { Settlement } from './review-link';
import { fieldsToShow, noteFor, requestIdToSend } from './session';

/** How the form tells what became of its ask, so Home does not go on listing it. */
interface AskAnswered {
  /** The main wallet's plan was answered. */
  readonly onSettled: (settlement: Settlement) => void;
  /** The AI allowance claimed an ask, or tried to. */
  readonly onClaim: (requestId: string, hold: ClaimHold) => void;
}

export interface SendAsk extends AskAnswered {
  readonly generation: number;
  readonly filled: SendChoice | null;
  readonly pinnedUnit: AmountUnit | null;
  readonly note: string | null;
  readonly onEdit: (draft: SendDraft) => void;
  readonly onMissingContact: () => void;
  readonly requestIdFor: (choice: SendChoice) => string | undefined;
}

export interface SwapAsk extends AskAnswered {
  readonly generation: number;
  readonly filled: SwapChoice | null;
  readonly pinnedUnit: SwapChoice['amount']['unit'] | null;
  readonly note: string | null;
  readonly onEdit: (choice: SwapChoice) => void;
  readonly requestIdFor: (choice: SwapChoice) => string | undefined;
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

function answersOf(inbox: InboxContextValue): AskAnswered {
  return {
    onSettled: (settlement) => {
      inbox.settle(settlement, null);
    },
    onClaim: (requestId, hold) => {
      inbox.settle(claimSettlement(hold), requestId);
    },
  };
}

function sendAskOf(
  inbox: InboxContextValue,
  userId: string,
  t: (key: NoteKeyOf) => string,
): SendAsk | null {
  const draft = inbox.session.send;
  const key = noteFor(inbox.session, userId, 'send');
  if (draft === null && key === null) return null;
  const fields = fieldsToShow(inbox.session, 'send');
  return {
    ...answersOf(inbox),
    generation: draft?.generation ?? 0,
    filled: fields?.kind === 'send' ? sendChoiceOf(fields) : null,
    pinnedUnit: draft?.pinnedUnit ?? null,
    note: key === null ? null : t(key),
    onEdit: (next) => {
      editSend(inbox, next);
    },
    onMissingContact: () => {
      inbox.apply({ type: 'missing-contact' });
    },
    requestIdFor: (choice) => requestIdOf(inbox, userId, askFromSend(sendDraft(choice))),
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
  const fields = fieldsToShow(inbox.session, 'swap');
  return {
    ...answersOf(inbox),
    generation: draft?.generation ?? 0,
    filled: fields?.kind === 'swap' ? swapChoiceOf(fields) : null,
    pinnedUnit: draft?.pinnedUnit ?? null,
    note: key === null ? null : t(key),
    onEdit: (choice) => {
      inbox.apply({ type: 'edit', fields: askFromSwap(choice) });
    },
    requestIdFor: (choice) => requestIdOf(inbox, userId, askFromSwap(choice)),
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
