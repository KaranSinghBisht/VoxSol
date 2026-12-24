import { describe, expect, it } from 'vitest';
import {
  editReview,
  noteKey,
  openReview,
  requestIdFor,
  reviewEffects,
  reviewForUser,
  settlePlan,
  type AskFields,
  type ReviewAction,
  type ReviewLink,
} from '../review-link';
import { EMPTY_SESSION, reduceSession, requestIdToSend } from '../session';
import { ID, SEND_FIELDS, SWAP_FIELDS, USER } from './fixtures';

function opened(fields: AskFields = SEND_FIELDS): ReviewLink {
  return openReview(USER, ID, 'claude', fields);
}

describe('the request id on the form', () => {
  it('keeps the id while the fields are unchanged', () => {
    const link = opened();
    expect(requestIdFor(link, SEND_FIELDS)).toBe(ID);
    expect(requestIdFor(link, { ...SEND_FIELDS, amount: '10 ' })).toBe(ID);
    expect(noteKey(link)).toBe('noteAsked');
  });

  it('drops the id on each single edit, for good: putting the field back does not restore it', () => {
    const edits: AskFields[] = [
      { ...SEND_FIELDS, token: 'SOL' },
      { ...SEND_FIELDS, amount: '11' },
      { ...SEND_FIELDS, unit: 'inr' },
      { ...SEND_FIELDS, contactName: 'Rahul' },
      { ...SEND_FIELDS, contactAddress: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' },
    ];
    for (const edited of edits) {
      const changed = editReview(opened(), edited);
      expect(changed.standing).toBe('changed');
      expect(requestIdFor(changed, edited)).toBeNull();
      expect(noteKey(changed)).toBe('noteChanged');
      const putBack = editReview(changed, SEND_FIELDS);
      expect(putBack.standing).toBe('changed');
      expect(requestIdFor(putBack, SEND_FIELDS)).toBeNull();
      expect(noteKey(putBack)).toBe('noteChanged');
    }
    const swapped = editReview(openReview(USER, ID, 'claude', SWAP_FIELDS), {
      ...SWAP_FIELDS,
      to: 'USDT',
    });
    expect(requestIdFor(swapped, swapped.current)).toBeNull();
    expect(requestIdFor(editReview(swapped, SWAP_FIELDS), SWAP_FIELDS)).toBeNull();
  });

  it('does nothing but record a tap: opening, editing and settling do not plan', () => {
    const actions: ReviewAction[] = ['open', 'edit', 'settle', 'press'];
    for (const action of actions) {
      expect(reviewEffects(action)).toEqual({
        plan: action === 'press',
        fetchQuote: false,
        openSheet: false,
      });
    }
    const review = reduceSession(EMPTY_SESSION, {
      type: 'review',
      userId: USER,
      requestId: ID,
      who: 'claude',
      fields: SEND_FIELDS,
    });
    expect(review.effects).toEqual(reviewEffects('open'));
    expect(review.opened).toBe(true);
    const edited = reduceSession(review.session, {
      type: 'edit',
      fields: { ...SEND_FIELDS, amount: '11' },
    });
    expect(edited.effects.plan).toBe(false);
    expect(edited.effects.openSheet).toBe(false);
    const expired = reduceSession(review.session, { type: 'settle', settlement: 'expired' });
    expect(expired.effects).toEqual(reviewEffects('settle'));
    expect(expired.session.link?.standing).toBe('expired');
    expect(noteKey(expired.session.link)).toBe('noteRanOut');
    expect(expired.session.link?.current).toEqual(SEND_FIELDS);
    expect(expired.session.send?.fields).toEqual(SEND_FIELDS);
    expect(requestIdToSend(expired.session, USER, SEND_FIELDS)).toBeNull();
  });

  it('forgets the id once a plan sent with it has been answered, and does not retry a gone ask', () => {
    const link = opened();
    const spent = settlePlan(link, 'linked');
    expect(spent.standing).toBe('spent');
    expect(spent.current).toEqual(SEND_FIELDS);
    expect(requestIdFor(spent, SEND_FIELDS)).toBeNull();
    expect(noteKey(spent)).toBeNull();
    expect(settlePlan(spent, 'expired').standing).toBe('spent');
    expect(settlePlan(spent, 'gone').standing).toBe('spent');
    const gone = settlePlan(link, 'gone');
    expect(gone.standing).toBe('gone');
    expect(gone.current).toEqual(SEND_FIELDS);
    expect(requestIdFor(gone, SEND_FIELDS)).toBeNull();
    expect(noteKey(gone)).toBe('noteGone');
    const answered = settlePlan(link, 'answered');
    expect(answered.standing).toBe('answered');
    expect(noteKey(answered)).toBe('noteAnswered');
    expect(requestIdFor(answered, SEND_FIELDS)).toBeNull();
    expect(requestIdFor(settlePlan(link, 'retry'), SEND_FIELDS)).toBe(ID);
    const step = reduceSession(
      { ...EMPTY_SESSION, link: gone, send: null, swap: null },
      { type: 'settle', settlement: 'gone' },
    );
    expect(step.effects.plan).toBe(false);
  });

  it('drops the open ask on sign-out and for a different user', () => {
    const review = reduceSession(EMPTY_SESSION, {
      type: 'review',
      userId: USER,
      requestId: ID,
      who: 'app',
      fields: SWAP_FIELDS,
    });
    expect(noteKey(review.session.link)).toBe('noteAskedApp');
    expect(reviewForUser(review.session.link, 'someone-else')).toBeNull();
    expect(reviewForUser(review.session.link, null)).toBeNull();
    const signedOut = reduceSession(review.session, { type: 'sign-out' });
    expect(signedOut.session.link).toBeNull();
    expect(signedOut.session.swap).toBeNull();
    expect(requestIdToSend(signedOut.session, USER, SWAP_FIELDS)).toBeNull();
    const other = reduceSession(review.session, { type: 'sign-in', userId: 'someone-else' });
    expect(other.session).toEqual(EMPTY_SESSION);
  });
});
