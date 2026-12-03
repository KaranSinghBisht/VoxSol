import { describe, expect, it } from 'vitest';
import { MAX_TOKEN_LENGTH, readBearerToken } from '../server/access-token';

const TOKEN = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln';

const withAuthorization = (value: string) => new Headers({ authorization: value });

describe('readBearerToken', () => {
  it('reads the token from an Authorization header', () => {
    expect(readBearerToken(withAuthorization(`Bearer ${TOKEN}`))).toEqual({
      ok: true,
      token: TOKEN,
    });
  });

  it.each(['bearer', 'BEARER', 'bEaReR'])('accepts the scheme written %s', (scheme) => {
    expect(readBearerToken(withAuthorization(`${scheme} ${TOKEN}`))).toEqual({
      ok: true,
      token: TOKEN,
    });
  });

  it('accepts more than one space before the token', () => {
    expect(readBearerToken(withAuthorization(`Bearer   ${TOKEN}`))).toEqual({
      ok: true,
      token: TOKEN,
    });
  });

  it('reports a missing header as missing', () => {
    expect(readBearerToken(new Headers())).toEqual({ ok: false, reason: 'missing' });
  });

  it('reports an empty header as missing', () => {
    expect(readBearerToken(withAuthorization(''))).toEqual({ ok: false, reason: 'missing' });
  });

  it.each([
    ['another scheme', `Basic ${TOKEN}`],
    ['the scheme alone', 'Bearer'],
    ['the scheme and spaces only', 'Bearer    '],
    ['no space after the scheme', `Bearer${TOKEN}`],
    ['two tokens', `Bearer ${TOKEN} ${TOKEN}`],
    ['two headers joined by a comma', `Bearer ${TOKEN}, Bearer ${TOKEN}`],
    ['a tab instead of a space', `Bearer\t${TOKEN}`],
    ['a quoted token', `Bearer "${TOKEN}"`],
    ['a character outside the token alphabet', `Bearer ${TOKEN}$`],
    ['padding before the end', `Bearer ab=cd`],
    ['the token alone', TOKEN],
  ])('rejects %s', (_label, value) => {
    expect(readBearerToken(withAuthorization(value))).toEqual({ ok: false, reason: 'invalid' });
  });

  it('accepts a token of exactly 4096 characters', () => {
    const token = 'a'.repeat(MAX_TOKEN_LENGTH);
    expect(readBearerToken(withAuthorization(`Bearer ${token}`))).toEqual({ ok: true, token });
  });

  it('rejects a token over 4096 characters', () => {
    const token = 'a'.repeat(MAX_TOKEN_LENGTH + 1);
    expect(readBearerToken(withAuthorization(`Bearer ${token}`))).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });
});
