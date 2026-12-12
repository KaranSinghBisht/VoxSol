import { describe, expect, it } from 'vitest';
import { EMPTY_INBOX } from '../inbox-rows';
import { EMPTY_SESSION, noteFor, openAskExpired, reduceSession, requestIdToSend } from '../session';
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

describe('an ask that expires while the form is open', () => {
  it('drops the id when the row is gone or its seconds hit zero, and not while the page is stale', () => {
    const opened = reduceSession(EMPTY_SESSION, review).session;
    const live = {
      ...EMPTY_INBOX,
      userId: USER,
      known: true,
      rows: [
        { request: swapRequest({ id: ID, secondsLeft: 30 }), receivedAt: 0, declineError: false },
      ],
    };
    expect(openAskExpired(opened, live, 0, USER)).toBe(false);
    expect(openAskExpired(opened, live, 30_000, USER)).toBe(true);
    expect(openAskExpired(opened, { ...live, rows: [] }, 0, USER)).toBe(true);
    expect(openAskExpired(opened, { ...live, stale: true, rows: [] }, 0, USER)).toBe(false);
    expect(openAskExpired(opened, { ...live, declining: [ID] }, 0, USER)).toBe(false);
    expect(openAskExpired(opened, live, 0, null)).toBe(false);
  });

  it('does not expire an ask that was already answered or already expired', () => {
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
    expect(openAskExpired(answered, live, 30_000, USER)).toBe(false);
    expect(openAskExpired(expired, live, 30_000, USER)).toBe(false);
    expect(noteFor(answered, USER, 'send')).toBe('noteAnswered');
    expect(noteFor(expired, USER, 'send')).toBe('noteRanOut');
  });
});
