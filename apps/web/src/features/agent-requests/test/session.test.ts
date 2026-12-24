import { describe, expect, it } from 'vitest';
import { EMPTY_INBOX } from '../inbox-rows';
import {
  EMPTY_SESSION,
  fieldsToShow,
  noteFor,
  openAskOver,
  reduceSession,
  requestIdToSend,
} from '../session';
import { ID, ID_2, SEND_FIELDS, SWAP_FIELDS, USER, swapRequest } from './fixtures';

const review = {
  type: 'review' as const,
  userId: USER,
  requestId: ID,
  who: 'claude' as const,
  fields: SEND_FIELDS,
};

describe('a form the user was already typing', () => {
  it('asks before replacing it, and a tap on keep mine leaves it and does not open the ask', () => {
    const typed = reduceSession(EMPTY_SESSION, {
      type: 'edit',
      fields: { ...SEND_FIELDS, amount: '3' },
    });
    expect(typed.effects.plan).toBe(false);
    const asked = reduceSession(typed.session, review);
    expect(asked.opened).toBe(false);
    expect(asked.effects.plan).toBe(false);
    expect(asked.effects.fetchQuote).toBe(false);
    expect(asked.effects.openSheet).toBe(false);
    expect(asked.session.send?.fields.amount).toBe('3');
    const kept = reduceSession(asked.session, { type: 'keep-mine' });
    expect(kept.opened).toBe(false);
    expect(kept.session.pending).toBeNull();
    expect(kept.session.link).toBeNull();
    expect(requestIdToSend(kept.session, USER, SEND_FIELDS)).toBeNull();
  });

  it('opens the ask only after they agree to replace, still without planning', () => {
    const typed = reduceSession(EMPTY_SESSION, {
      type: 'edit',
      fields: { ...SEND_FIELDS, amount: '3' },
    });
    const asked = reduceSession(typed.session, review);
    const replaced = reduceSession(asked.session, { type: 'confirm-replace' });
    expect(replaced.opened).toBe(true);
    expect(replaced.effects.plan).toBe(false);
    expect(replaced.session.send?.fields).toEqual(SEND_FIELDS);
    expect(replaced.session.send?.pinnedUnit).toBe('token');
    expect(requestIdToSend(replaced.session, USER, SEND_FIELDS)).toBe(ID);
  });

  it('replaces a prefill they have not edited, without asking', () => {
    const first = reduceSession(EMPTY_SESSION, review);
    const second = reduceSession(first.session, {
      ...review,
      requestId: ID_2,
      fields: { ...SEND_FIELDS, amount: '4' },
    });
    expect(second.opened).toBe(true);
    expect(second.session.pending).toBeNull();
    expect(second.session.send?.fields.amount).toBe('4');
    expect(requestIdToSend(second.session, USER, { ...SEND_FIELDS, amount: '4' })).toBe(ID_2);
  });
});

describe('an ask of the other kind', () => {
  const swapReview = { ...review, requestId: ID_2, fields: SWAP_FIELDS };

  it('clears an untouched prefill of the first: no fields a model chose shown as the user’s', () => {
    const sent = reduceSession(EMPTY_SESSION, review);
    const swapped = reduceSession(sent.session, swapReview);
    expect(swapped.session.send).toBeNull();
    expect(noteFor(swapped.session, USER, 'send')).toBeNull();
    expect(requestIdToSend(swapped.session, USER, SEND_FIELDS)).toBeNull();
    expect(swapped.session.swap?.fields).toEqual(SWAP_FIELDS);
  });

  it('treats a form edited and put back as the user’s own: a new ask asks before replacing it', () => {
    const sent = reduceSession(EMPTY_SESSION, review);
    const edited = reduceSession(sent.session, {
      type: 'edit',
      fields: { ...SEND_FIELDS, amount: '3' },
    });
    const putBack = reduceSession(edited.session, { type: 'edit', fields: SEND_FIELDS });
    const again = reduceSession(putBack.session, {
      ...review,
      requestId: ID_2,
      fields: { ...SEND_FIELDS, amount: '4' },
    });
    expect(again.opened).toBe(false);
    expect(again.session.pending).not.toBeNull();
  });

  it('keeps what the user edited, as their own, with no id', () => {
    const sent = reduceSession(EMPTY_SESSION, review);
    const edited = reduceSession(sent.session, {
      type: 'edit',
      fields: { ...SEND_FIELDS, amount: '3' },
    });
    const swapped = reduceSession(edited.session, swapReview);
    expect(swapped.session.send?.fields.amount).toBe('3');
    expect(requestIdToSend(swapped.session, USER, { ...SEND_FIELDS, amount: '3' })).toBeNull();
  });
});

describe('an ask that was paid from its form', () => {
  const opened = reduceSession(EMPTY_SESSION, review).session;
  const paid = { type: 'settle', settlement: 'linked', requestId: ID } as const;

  it('is not filled in again, and says nothing about it', () => {
    expect(fieldsToShow(opened, 'send')).toEqual(SEND_FIELDS);
    const { session } = reduceSession(opened, paid);
    expect(fieldsToShow(session, 'send')).toBeNull();
    expect(noteFor(session, USER, 'send')).toBeNull();
    expect(requestIdToSend(session, USER, SEND_FIELDS)).toBeNull();
    // The form that is still open keeps its place: only the next one starts empty.
    expect(session.send?.generation).toBe(opened.send?.generation);
  });

  it('keeps what they typed for another payment', () => {
    const another = { ...SEND_FIELDS, amount: '3' };
    const { session } = reduceSession(opened, paid);
    const typed = reduceSession(session, { type: 'edit', fields: another }).session;
    expect(fieldsToShow(typed, 'send')).toEqual(another);
  });

  it('leaves another ask alone, opened before the answer came', () => {
    const second = { ...review, requestId: ID_2, fields: { ...SEND_FIELDS, amount: '4' } };
    const { session } = reduceSession(opened, second);
    expect(reduceSession(session, paid).session).toBe(session);
    expect(reduceSession(session, { ...paid, requestId: ID_2 }).session.link?.standing).toBe(
      'spent',
    );
  });
});

describe('an ask that ends while its form is open', () => {
  it('ran out when its time did, was ended elsewhere when it left sooner, and stands while the page is stale', () => {
    const opened = reduceSession(EMPTY_SESSION, review).session;
    const live = {
      ...EMPTY_INBOX,
      userId: USER,
      known: true,
      rows: [
        { request: swapRequest({ id: ID, secondsLeft: 30 }), receivedAt: 0, declineError: false },
      ],
    };
    expect(openAskOver(opened, live, 0, USER)).toBeNull();
    expect(openAskOver(opened, live, 30_000, USER)).toBe('expired');
    expect(openAskOver(opened, { ...live, rows: [] }, 0, USER)).toBe('gone');
    expect(openAskOver(opened, { ...live, stale: true, rows: [] }, 0, USER)).toBeNull();
    expect(openAskOver(opened, { ...live, declining: [ID] }, 0, USER)).toBeNull();
    expect(openAskOver(opened, live, 0, null)).toBeNull();
  });

  it('ends once: not again when it was already answered or had run out', () => {
    const opened = reduceSession(EMPTY_SESSION, review).session;
    if (opened.link === null) throw new Error('setup');
    const live = {
      ...EMPTY_INBOX,
      userId: USER,
      known: true,
      rows: [
        { request: swapRequest({ id: ID, secondsLeft: 30 }), receivedAt: 0, declineError: false },
      ],
    };
    const answered = { ...opened, link: { ...opened.link, standing: 'answered' as const } };
    const expired = { ...opened, link: { ...opened.link, standing: 'expired' as const } };
    expect(openAskOver(answered, live, 30_000, USER)).toBeNull();
    expect(openAskOver(expired, live, 30_000, USER)).toBeNull();
    expect(noteFor(answered, USER, 'send')).toBe('noteAnswered');
    expect(noteFor(expired, USER, 'send')).toBe('noteRanOut');
  });
});
