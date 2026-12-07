import { describe, expect, it, vi } from 'vitest';
import { ok, SIGNED_OUT, unavailable } from '@/features/auth/api-outcome';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { SAVE_PROBLEMS } from '../first-use-flow';
import { fetchOnboarding, saveFirstUse } from '../onboarding-api';
import { readOnboarding, showsFirstUse } from '../onboarding-check';

const USER = 'did:privy:example000000000000000000';

describe('readOnboarding', () => {
  it('reads today’s /api/me, without the field, as absent', () => {
    expect(readOnboarding({ userId: USER }, USER)).toEqual(ok('absent'));
  });

  it.each(['required', 'done'] as const)('reads %s', (state) => {
    expect(readOnboarding({ userId: USER, onboarding: state }, USER)).toEqual(ok(state));
  });

  it('is signed out when /api/me names another user, and unavailable for a body it never sends', () => {
    expect(readOnboarding({ userId: 'did:privy:someoneelse' }, USER)).toEqual(SIGNED_OUT);
    expect(readOnboarding({ userId: USER, onboarding: 'later' }, USER)).toEqual(unavailable());
    expect(readOnboarding('<html>', USER)).toEqual(unavailable());
  });
});

describe('showsFirstUse', () => {
  const base = { answer: 'required', hasWallet: true, sessionRefused: false } as const;

  it('shows only for a definite required, with a wallet, in a session still accepted', () => {
    expect(showsFirstUse(base)).toBe(true);
  });

  it.each([
    ['no answer yet', { answer: null }],
    ['a server without onboarding', { answer: 'absent' }],
    ['first use done', { answer: 'done' }],
    ['no wallet yet', { hasWallet: false }],
    ['a refused session', { sessionRefused: true }],
  ] as const)('leaves the view as it was with %s', (_case, change) => {
    expect(showsFirstUse({ ...base, ...change })).toBe(false);
  });
});

describe('the onboarding calls', () => {
  const deps = (response: Response) => ({
    getToken: () => Promise.resolve('token-1'),
    fetch: vi.fn<typeof fetch>(() => Promise.resolve(response)),
  });

  it('asks /api/me for the state', async () => {
    const answer = await fetchOnboarding(
      USER,
      new AbortController().signal,
      deps(Response.json({ userId: USER, onboarding: 'required' })),
    );
    expect(answer).toEqual(ok('required'));
  });

  it('reads a fixed error code from POST /api/onboarding as the screen explains it', async () => {
    const saving = (response: Response) =>
      saveFirstUse({} as never, new AbortController().signal, deps(response));
    expect(await saving(Response.json({ error: 'outdated_version' }, { status: 409 }))).toEqual(
      ok('outdated'),
    );
    expect(await saving(Response.json({ onboarding: 'done' }))).toEqual(ok('saved'));
    expect(await saving(Response.json({ error: 'not_found' }, { status: 404 }))).toEqual(
      unavailable(),
    );
  });
});

describe('the Onboarding messages', () => {
  it('explains every save problem in both languages, without an em dash', () => {
    expect(Object.keys(en.Onboarding.problems).sort()).toEqual([...SAVE_PROBLEMS].sort());
    expect(Object.keys(hi.Onboarding.problems).sort()).toEqual([...SAVE_PROBLEMS].sort());
    expect(JSON.stringify([en.Onboarding, hi.Onboarding])).not.toContain(
      String.fromCodePoint(0x2014),
    );
  });
});
