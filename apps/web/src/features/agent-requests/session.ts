import { stillWaiting } from './countdown';
import { replaceDecision } from './fill-guard';
import type { InboxState } from './inbox-rows';
import {
  editReview,
  fieldSignature,
  fieldsMatch,
  noteKey,
  openReview,
  requestIdFor,
  reviewEffects,
  reviewForUser,
  settlePlan,
  type AmountUnit,
  type AskFields,
  type NoteKey,
  type ReviewEffects,
  type ReviewLink,
  type Settlement,
  type Who,
} from './review-link';

export interface Draft {
  readonly generation: number;
  readonly fields: AskFields;
  readonly dirty: boolean;
  readonly signature: string;
  /** The asked unit, kept in the form's list so a rupee amount is not shown as tokens. */
  readonly pinnedUnit: AmountUnit | null;
}

export interface PendingReplace {
  readonly userId: string;
  readonly requestId: string;
  readonly who: Who;
  readonly fields: AskFields;
}

export interface Session {
  readonly link: ReviewLink | null;
  readonly send: Draft | null;
  readonly swap: Draft | null;
  readonly pending: PendingReplace | null;
}

export const EMPTY_SESSION: Session = { link: null, send: null, swap: null, pending: null };

export interface SessionStep {
  readonly session: Session;
  readonly effects: ReviewEffects;
  /** True when the form should open on this ask. Never starts a plan. */
  readonly opened: boolean;
}

type ReviewEvent = {
  readonly type: 'review';
  readonly userId: string;
  readonly requestId: string;
  readonly who: Who;
  readonly fields: AskFields;
};

type SettleEvent = {
  readonly type: 'settle';
  readonly settlement: Settlement;
  /** The ask this is about, when it is known: another may be open by now. */
  readonly requestId?: string | null;
};

export type SessionEvent =
  | { readonly type: 'sign-in'; readonly userId: string }
  | { readonly type: 'sign-out' }
  | ReviewEvent
  | { readonly type: 'confirm-replace' }
  | { readonly type: 'keep-mine' }
  | { readonly type: 'edit'; readonly fields: AskFields }
  | { readonly type: 'missing-contact' }
  | SettleEvent;

const QUIET: ReviewEffects = reviewEffects('edit');

function step(session: Session, effects: ReviewEffects, opened = false): SessionStep {
  return { session, effects, opened };
}

/** Every event here leaves planning, quoting, and the sheet alone. */
export function reduceSession(session: Session, event: SessionEvent): SessionStep {
  switch (event.type) {
    case 'sign-in':
      return step(session.link?.userId === event.userId ? session : EMPTY_SESSION, QUIET);
    case 'sign-out':
      return step(EMPTY_SESSION, QUIET);
    case 'review':
      return review(session, event);
    case 'confirm-replace':
      return confirm(session);
    case 'keep-mine':
      return step({ ...session, pending: null }, QUIET);
    case 'edit':
      return edit(session, event.fields);
    case 'missing-contact':
      return step(settle(session, { settlement: 'gone' }), reviewEffects('settle'));
    case 'settle':
      return step(settle(session, event), reviewEffects('settle'));
  }
}

function review(session: Session, event: ReviewEvent): SessionStep {
  const held = draftOf(session, event.fields.kind);
  const decision = replaceDecision(heldForm(held), { signature: fieldSignature(event.fields) });
  if (decision === 'ask') {
    return step({ ...session, pending: pendingOf(event) }, reviewEffects('open'));
  }
  return step(applyReview(session, event), reviewEffects('open'), true);
}

function confirm(session: Session): SessionStep {
  const pending = session.pending;
  if (pending === null) return step(session, reviewEffects('open'));
  return step(applyReview(session, { type: 'review', ...pending }), reviewEffects('open'), true);
}

function applyReview(session: Session, event: ReviewEvent): Session {
  const kind = event.fields.kind;
  const previous = draftOf(session, kind);
  const draft: Draft = {
    generation: (previous?.generation ?? 0) + 1,
    fields: event.fields,
    dirty: false,
    signature: fieldSignature(event.fields),
    pinnedUnit: event.fields.unit,
  };
  // The single link now points at this ask. The other form keeps its draft
  // only if the user edited it: an untouched one would show what another ask
  // chose, with no note and no id, as if the user had typed it.
  return {
    link: openReview(event.userId, event.requestId, event.who, event.fields),
    pending: null,
    send: kind === 'send' ? draft : keepEdited(session.send),
    swap: kind === 'swap' ? draft : keepEdited(session.swap),
  };
}

function keepEdited(draft: Draft | null): Draft | null {
  return draft?.dirty === true ? draft : null;
}

function edit(session: Session, fields: AskFields): SessionStep {
  const kind = fields.kind;
  const link =
    session.link !== null && session.link.origin.kind === kind
      ? editReview(session.link, fields)
      : session.link;
  const previous = draftOf(session, kind);
  const draft: Draft = {
    generation: previous?.generation ?? 0,
    fields,
    dirty: isDirty(link, fields),
    signature: fieldSignature(fields),
    pinnedUnit: previous?.pinnedUnit ?? null,
  };
  return step(
    {
      ...session,
      link,
      send: kind === 'send' ? draft : session.send,
      swap: kind === 'swap' ? draft : session.swap,
    },
    reviewEffects('edit'),
  );
}

function isDirty(link: ReviewLink | null, fields: AskFields): boolean {
  if (link === null || link.origin.kind !== fields.kind) return true;
  // Once changed, gone or spent, the form is the user's own, whatever it holds.
  if (link.standing !== 'asked') return true;
  return !fieldsMatch(link.origin, fields);
}

function settle(
  session: Session,
  { settlement, requestId = null }: Pick<SettleEvent, 'settlement' | 'requestId'>,
): Session {
  const { link } = session;
  if (link === null || (requestId !== null && requestId !== link.requestId)) return session;
  return { ...session, link: settlePlan(link, settlement) };
}

function draftOf(session: Session, kind: AskFields['kind']): Draft | null {
  return kind === 'send' ? session.send : session.swap;
}

function heldForm(draft: Draft | null): { dirty: boolean; signature: string } | null {
  if (draft === null) return null;
  return { dirty: draft.dirty, signature: draft.signature };
}

function pendingOf(event: ReviewEvent): PendingReplace {
  return { userId: event.userId, requestId: event.requestId, who: event.who, fields: event.fields };
}

/** The id for a form submit, or null when this user should pay by hand. */
export function requestIdToSend(
  session: Session,
  userId: string | null,
  fields: AskFields,
): string | null {
  return requestIdFor(reviewForUser(session.link, userId), fields);
}

/** The line above the form for this kind, already chosen, or null when there is none. */
export function noteFor(
  session: Session,
  userId: string | null,
  kind: AskFields['kind'],
): NoteKey | null {
  const link = reviewForUser(session.link, userId);
  if (link === null || link.origin.kind !== kind) return null;
  return noteKey(link);
}

/**
 * What the form opens on, or null for an empty one. Once an ask was answered
 * from it, coming back does not fill it with the same payment again.
 */
export function fieldsToShow(session: Session, kind: AskFields['kind']): AskFields | null {
  const fields = draftOf(session, kind)?.fields ?? null;
  const { link } = session;
  if (fields === null || link?.standing !== 'spent') return fields;
  return fieldsMatch(link.origin, fields) ? null : fields;
}

/**
 * How the open ask ended while its form was open, or null while it stands. It
 * ran out only when its time did, here on the screen. One that left the list
 * sooner was paid, declined or taken back somewhere else, so the form must not
 * invite paying it by hand. A stale inbox (the page just became visible,
 * before the fresh read) does not count: a slept phone keeps no time.
 */
export function openAskOver(
  session: Session,
  inbox: InboxState,
  now: number,
  userId: string | null,
): 'gone' | 'expired' | null {
  const link = reviewForUser(session.link, userId);
  if (link === null || (link.standing !== 'asked' && link.standing !== 'changed')) return null;
  if (!inbox.known || inbox.stale || inbox.declining.includes(link.requestId)) return null;
  const row = inbox.rows.find((each) => each.request.id === link.requestId);
  if (row === undefined) return 'gone';
  const timed = { secondsLeft: row.request.secondsLeft, receivedAt: row.receivedAt };
  return stillWaiting(timed, now) ? null : 'expired';
}
