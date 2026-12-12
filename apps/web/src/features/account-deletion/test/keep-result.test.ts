import { describe, expect, it } from 'vitest';
import { ok } from '@/features/auth/api-outcome';
import { bannerAfterKeep, keepDeletion } from '../deletion-api';

function answering(status: number, body: unknown) {
  return {
    getToken: () => Promise.resolve('token'),
    fetch: () => Promise.resolve(Response.json(body, { status })),
    now: () => 0,
  };
}

const keep = (status: number, body: unknown) =>
  keepDeletion(new AbortController().signal, answering(status, body));

describe('what a tap on Keep found', () => {
  it('reads a 200 as kept and a 409 nothing_to_keep as nothing to undo', async () => {
    await expect(keep(200, { deletionDate: null })).resolves.toEqual(ok('kept'));
    await expect(keep(409, { error: 'nothing_to_keep' })).resolves.toEqual(ok('nothing_to_keep'));
    await expect(keep(409, { error: 'account_gone' })).resolves.toEqual(ok('account_gone'));
    expect((await keep(409, { error: 'other' })).kind).toBe('unavailable');
  });

  it('shows the account as gone only when the server says the row was just made', () => {
    expect(bannerAfterKeep('account_gone')).toBe('gone');
    expect(bannerAfterKeep('kept')).toBe('clear');
    expect(bannerAfterKeep('nothing_to_keep')).toBe('clear');
  });
});
