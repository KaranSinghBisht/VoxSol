import { describe, expect, it, vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import { withDeletionDate } from '../attach-deletion';

const SECRET = 'needle-phrase-not-in-the-class-name';

function session(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

describe('deletionDate on GET /api/me', () => {
  it('leaves a body with no onboarding unchanged, and does not read a date', async () => {
    const read = vi.fn<(id: string) => Promise<Date | null>>();
    const response = session({ userId: 'did:privy:abc' });
    const out = await withDeletionDate(response, read, vi.fn());
    expect(read).not.toHaveBeenCalled();
    expect(await out.json()).toEqual({ userId: 'did:privy:abc' });
  });

  it('adds the due instant when onboarding is present', async () => {
    const due = new Date('2026-12-18T18:30:00.000Z');
    const out = await withDeletionDate(
      session({ userId: 'did:privy:abc', onboarding: 'done' }),
      () => Promise.resolve(due),
      vi.fn(),
    );
    expect(await out.json()).toEqual({
      userId: 'did:privy:abc',
      onboarding: 'done',
      deletionDate: '2026-12-18T18:30:00.000Z',
    });
    expect(out.headers.get('cache-control')).toBe('no-store');
  });

  it('adds null when the account is not waiting to be deleted', async () => {
    const out = await withDeletionDate(
      session({ userId: 'did:privy:abc', onboarding: 'required' }),
      () => Promise.resolve(null),
      vi.fn(),
    );
    expect(await out.json()).toEqual({
      userId: 'did:privy:abc',
      onboarding: 'required',
      deletionDate: null,
    });
  });

  it('returns the original body when the date cannot be read, and logs no message', async () => {
    const log = vi.fn<ServerLog>();
    const out = await withDeletionDate(
      session({ userId: 'did:privy:abc', onboarding: 'done' }),
      () => Promise.reject(new Error(SECRET)),
      log,
    );
    expect(await out.json()).toEqual({ userId: 'did:privy:abc', onboarding: 'done' });
    expect(log).toHaveBeenCalledWith('me.deletion_unreadable', { failure: 'Error' });
    expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
  });

  it('does not read a date for a refusal', async () => {
    const read = vi.fn<(id: string) => Promise<Date | null>>();
    const out = await withDeletionDate(session({ error: 'unauthorized' }, 401), read, vi.fn());
    expect(out.status).toBe(401);
    expect(read).not.toHaveBeenCalled();
  });
});
