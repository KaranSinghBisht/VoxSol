import { describe, expect, it } from 'vitest';
import { ok } from '@/features/auth/api-outcome';
import { erasedAlready, keepDeletion } from '../deletion-api';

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
    expect((await keep(409, { error: 'other' })).kind).toBe('unavailable');
  });

  it('calls the account erased only once its date has passed', () => {
    const due = '2026-12-20T00:00:00.000Z';
    expect(erasedAlready(due, Date.parse(due) - 1)).toBe(false);
    expect(erasedAlready(due, Date.parse(due))).toBe(true);
  });
});
