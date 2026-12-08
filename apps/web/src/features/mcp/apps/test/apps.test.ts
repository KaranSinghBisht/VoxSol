import { describe, expect, it, vi } from 'vitest';
import { ok } from '@/features/auth/api-outcome';
import { disconnectApp, fetchApps, type AppsResponse } from '../apps-api';
import { cardShows, claudeCodeCommand, eventKey } from '../apps-model';

const GRANT = '0b6c4c1e-8a59-4a8e-9e43-7d1b2f0c9a11';
const AT = '2026-12-08T10:00:00.000Z';

const APPS: AppsResponse = {
  offer: { connectorUrl: 'https://voxsol.app/mcp' },
  apps: [
    {
      grantId: GRANT,
      name: 'Claude',
      host: 'claude.ai',
      scopes: ['read'],
      connectedAt: AT,
      lastUsedAt: null,
    },
  ],
  events: [{ grantId: GRANT, name: 'Claude', at: AT, kind: 'connected', scopes: ['read'] }],
};

function answering(status: number, body: unknown) {
  const fetch = vi.fn(() => Promise.resolve(Response.json(body, { status })));
  return {
    fetch: fetch as unknown as typeof globalThis.fetch,
    getToken: () => Promise.resolve('t'),
  };
}

describe('Connected apps, as the browser reads them', () => {
  it('reads the list, and hides the card when there is no route or no database', async () => {
    const signal = new AbortController().signal;
    expect(await fetchApps(signal, answering(200, APPS))).toEqual(ok({ kind: 'apps', apps: APPS }));
    for (const status of [404, 503]) {
      expect(await fetchApps(signal, answering(status, {}))).toEqual(ok({ kind: 'not_available' }));
    }
    const strange = { ...APPS, apps: [{ ...APPS.apps[0], name: 'Evil app' }] };
    expect(await fetchApps(signal, answering(200, strange))).toMatchObject({ kind: 'unavailable' });
  });

  it('disconnects, and takes "already gone" as done', async () => {
    const signal = new AbortController().signal;
    expect(await disconnectApp(GRANT, signal, answering(200, { revoked: true }))).toEqual(ok(true));
    expect(await disconnectApp(GRANT, signal, answering(404, { error: 'app_unknown' }))).toEqual(
      ok(true),
    );
    expect(await disconnectApp(GRANT, signal, answering(500, {}))).toMatchObject({
      kind: 'unavailable',
    });
  });

  it('shows the card only with an offer, a connection or a history', () => {
    expect(cardShows(APPS)).toBe(true);
    expect(cardShows({ offer: null, apps: [], events: [] })).toBe(false);
    expect(cardShows({ offer: null, apps: [], events: APPS.events })).toBe(true);
  });

  it('words each event by what happened', () => {
    const base = { grantId: GRANT, name: 'Claude' as const, at: AT };
    expect(eventKey({ ...base, kind: 'revoked', by: 'replaced', connected: true })).toBe(
      'replaced',
    );
    expect(eventKey({ ...base, kind: 'revoked', by: 'replaced', connected: false })).toBe(
      'unfinishedCancelled',
    );
    expect(eventKey({ ...base, kind: 'revoked', by: 'mismatch', connected: false })).toBe(
      'mismatch',
    );
    expect(eventKey({ ...base, kind: 'reused', token: 'refresh' })).toBe('reusedRefresh');
    expect(eventKey({ ...base, kind: 'revoked', by: 'operator', connected: true })).toBe(
      'revokedOperator',
    );
  });

  it('gives Claude Code the documented one-line command', () => {
    expect(claudeCodeCommand('https://voxsol.app/mcp')).toBe(
      'claude mcp add --transport http voxsol https://voxsol.app/mcp',
    );
  });
});
