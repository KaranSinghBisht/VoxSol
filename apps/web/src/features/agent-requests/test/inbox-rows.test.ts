import { describe, expect, it } from 'vitest';
import {
  EMPTY_INBOX,
  inboxCardShows,
  reduceInbox,
  shownRows,
  type InboxState,
} from '../inbox-rows';
import { ID, ID_2, inbox, sendRequest, swapRequest } from './fixtures';

const NOW = 10_000;

function loaded(): InboxState {
  const older = swapRequest({ id: ID, createdAt: '2026-12-11T12:00:00.000Z' });
  const newer = sendRequest({ id: ID_2, createdAt: '2026-12-11T12:05:00.000Z' });
  return reduceInbox(
    { ...EMPTY_INBOX, userId: 'user' },
    { type: 'answer', body: inbox([older, newer]), now: NOW },
  );
}

describe('the rows on the card', () => {
  it('shows the newest ask first', () => {
    expect(shownRows(loaded(), NOW).map((row) => row.request.id)).toEqual([ID_2, ID]);
  });

  it('shows no row, and so no review, while the operator has paused', () => {
    const app = reduceInbox(
      { ...EMPTY_INBOX, userId: 'user' },
      { type: 'answer', body: inbox([swapRequest()], 'app'), now: NOW },
    );
    expect(shownRows(app, NOW)).toEqual([]);
    const user = reduceInbox(
      { ...EMPTY_INBOX, userId: 'user' },
      { type: 'answer', body: inbox([swapRequest()], 'user'), now: NOW },
    );
    expect(shownRows(user, NOW)).toHaveLength(1);
  });

  it('takes a declined row away at once, and puts only that row back when the server refuses', () => {
    const started = reduceInbox(loaded(), { type: 'decline-start', id: ID_2 });
    expect(shownRows(started, NOW).map((row) => row.request.id)).toEqual([ID]);
    const refused = reduceInbox(started, { type: 'decline-end', id: ID_2, result: 'failed' });
    const shown = shownRows(refused, NOW);
    expect(shown.map((row) => row.request.id)).toEqual([ID_2, ID]);
    expect(shown[0]?.declineError).toBe(true);
    expect(shown[1]?.declineError).toBe(false);
  });

  it('leaves a row gone when the server says it is no longer waiting', () => {
    const started = reduceInbox(loaded(), { type: 'decline-start', id: ID });
    const gone = reduceInbox(started, { type: 'decline-end', id: ID, result: 'gone' });
    expect(shownRows(gone, NOW).map((row) => row.request.id)).toEqual([ID_2]);
  });

  it('hides a row that is still declining when a poll returns it', () => {
    const started = reduceInbox(loaded(), { type: 'decline-start', id: ID_2 });
    const again = reduceInbox(started, {
      type: 'answer',
      body: inbox([swapRequest({ id: ID }), sendRequest({ id: ID_2 })]),
      now: NOW,
    });
    expect(shownRows(again, NOW).map((row) => row.request.id)).toEqual([ID]);
  });

  it('takes an answered row away for good, though a read already on its way still lists it', () => {
    const answered = reduceInbox(loaded(), { type: 'answered', id: ID_2 });
    expect(shownRows(answered, NOW).map((row) => row.request.id)).toEqual([ID]);
    const late = reduceInbox(answered, {
      type: 'answer',
      body: inbox([swapRequest({ id: ID }), sendRequest({ id: ID_2 })]),
      now: NOW,
    });
    expect(shownRows(late, NOW).map((row) => row.request.id)).toEqual([ID]);
  });

  it('does not restore a failed decline after sign-out', () => {
    const started = reduceInbox(loaded(), { type: 'decline-start', id: ID_2 });
    const signedOut = reduceInbox(started, { type: 'sign-out' });
    const late = reduceInbox(signedOut, { type: 'decline-end', id: ID_2, result: 'failed' });
    expect(late.rows).toEqual([]);
    expect(late.userId).toBeNull();
    expect(shownRows(late, NOW)).toEqual([]);
  });

  it('drops a different user, and hides rows after the page was asleep until a fresh answer', () => {
    const other = reduceInbox(loaded(), { type: 'sign-in', userId: 'other' });
    expect(other.rows).toEqual([]);
    const stale = reduceInbox(loaded(), { type: 'stale' });
    expect(shownRows(stale, NOW)).toEqual([]);
    expect(inboxCardShows(stale, NOW)).toBe(false);
    const fresh = reduceInbox(stale, {
      type: 'answer',
      body: inbox([swapRequest()]),
      now: NOW + 5,
    });
    expect(shownRows(fresh, NOW + 5)).toHaveLength(1);
  });

  it('drops a row at zero without another poll, and shows the card for a user or client pause only', () => {
    const waiting = loaded();
    expect(shownRows(waiting, NOW + 480_000)).toEqual([]);
    expect(inboxCardShows(waiting, NOW + 480_000)).toBe(false);
    const userPaused = reduceInbox(
      { ...EMPTY_INBOX, userId: 'user' },
      { type: 'answer', body: inbox([], 'user'), now: NOW },
    );
    expect(inboxCardShows(userPaused, NOW)).toBe(true);
    // With no app left that may ask, there is nothing to say about it on Home.
    const nobodyAsks = reduceInbox(userPaused, {
      type: 'answer',
      body: { ...inbox([], 'user'), canAsk: false },
      now: NOW,
    });
    expect(inboxCardShows(nobodyAsks, NOW)).toBe(false);
    const clientPaused = reduceInbox(userPaused, {
      type: 'answer',
      body: inbox([], 'client'),
      now: NOW,
    });
    // Claude's pause is lifted from Connected apps, not from under the balance.
    expect(inboxCardShows(clientPaused, NOW)).toBe(false);
    const appPaused = reduceInbox(userPaused, { type: 'answer', body: inbox([], 'app'), now: NOW });
    expect(inboxCardShows(appPaused, NOW)).toBe(false);
    expect(inboxCardShows(EMPTY_INBOX, NOW)).toBe(false);
  });
});
