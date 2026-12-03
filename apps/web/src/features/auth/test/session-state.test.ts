import { describe, expect, it } from 'vitest';
import { ok, SIGNED_OUT, tooManyRequests, unavailable } from '../api-outcome';
import {
  refusedUserAfter,
  sessionState,
  type CheckResult,
  type ServerSessionState,
} from '../session-state';

const USER = 'did:privy:cmx5user00000000000000000';
const OTHER = 'did:privy:cmx5other0000000000000000';

function check(outcome: CheckResult['outcome'], attempt = 0, userId = USER): CheckResult {
  return { userId, attempt, outcome };
}

describe('sessionState: answers from more than one route', () => {
  it('ends the session when a portfolio refresh gets a 401 after /api/me said 200', () => {
    // The session panel's check: /api/me answers 200, and reports it.
    const me = check(ok(USER));
    let refused = refusedUserAfter(null, USER, me.outcome);
    expect(sessionState(me, 0, refused, USER)).toBe('verified');

    // A later portfolio refresh gets a 401, and reports it to the same record.
    refused = refusedUserAfter(refused, USER, SIGNED_OUT);
    expect(sessionState(me, 0, refused, USER)).toBe('signed-out');
  });

  it("ends the session on /api/me's own 401, reported the same way", () => {
    const me = check(SIGNED_OUT);
    const refused = refusedUserAfter(null, USER, me.outcome);
    expect(sessionState(me, 0, refused, USER)).toBe('signed-out');
  });

  it('stays ended: a later 200 from any route does not bring the session back', () => {
    let refused = refusedUserAfter(null, USER, SIGNED_OUT);
    refused = refusedUserAfter(refused, USER, ok('holdings'));
    expect(sessionState(check(ok(USER)), 0, refused, USER)).toBe('signed-out');
  });

  it('is one ended state however many routes refused, so it shows once', () => {
    let refused = refusedUserAfter(null, USER, SIGNED_OUT);
    refused = refusedUserAfter(refused, USER, SIGNED_OUT);
    expect(refused).toBe(USER);
    expect(sessionState(check(SIGNED_OUT), 0, refused, USER)).toBe('signed-out');
  });

  it.each([
    ['an answer', ok('holdings')],
    ['a fault', unavailable(30)],
    ['too many requests', tooManyRequests(2)],
  ])('changes nothing on %s', (_label, outcome) => {
    expect(refusedUserAfter(null, USER, outcome)).toBeNull();
  });

  it('counts a refusal only for the user it was for', () => {
    const refused = refusedUserAfter(null, OTHER, SIGNED_OUT);
    expect(sessionState(check(ok(USER)), 0, refused, USER)).toBe('verified');
  });

  it.each<[string, CheckResult | null, number]>([
    ['still checking', null, 0],
    ['retrying', check(unavailable()), 1],
    ['unavailable', check(unavailable()), 0],
  ])('puts a refusal before a check that is %s', (_label, me, attempt) => {
    expect(sessionState(me, attempt, USER, USER)).toBe('signed-out');
  });
});

describe('sessionState: /api/me alone', () => {
  it.each<[string, CheckResult | null, number, ServerSessionState]>([
    ['no answer yet', null, 0, 'checking'],
    ['an answer for another user', check(ok(OTHER), 0, OTHER), 0, 'checking'],
    ['a 200', check(ok(USER)), 0, 'verified'],
    ['a 503', check(unavailable(30)), 0, 'unavailable'],
    ['an answer to an earlier attempt', check(unavailable(30)), 1, 'retrying'],
  ])('reads %s', (_label, me, attempt, expected) => {
    expect(sessionState(me, attempt, null, USER)).toBe(expected);
  });
});
