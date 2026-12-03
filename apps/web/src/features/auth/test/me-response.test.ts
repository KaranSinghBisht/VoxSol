import { describe, expect, it } from 'vitest';
import { ok, SIGNED_OUT, unavailable } from '../api-outcome';
import { readMeResponse } from '../me-response';

const USER_ID = 'did:privy:cmx5user00000000000000000';

describe('readMeResponse', () => {
  it('accepts the server naming the signed-in user', () => {
    expect(readMeResponse({ userId: USER_ID }, USER_ID)).toEqual(ok(USER_ID));
  });

  it('treats a token for someone else as a session that has ended', () => {
    expect(readMeResponse({ userId: 'did:privy:someone-else' }, USER_ID)).toEqual(SIGNED_OUT);
  });

  it.each([
    ['null', null],
    ['a string', 'ok'],
    ['an object without userId', { error: 'unavailable' }],
    ['a non-string userId', { userId: 42 }],
  ])('treats %s as unavailable', (_label, body) => {
    expect(readMeResponse(body, USER_ID)).toEqual(unavailable());
  });
});
