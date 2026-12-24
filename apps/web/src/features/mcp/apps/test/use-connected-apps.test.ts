import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { runHook } from '@/testing/run-hook';
import { useConnectedApps } from '../use-connected-apps';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

const GRANT = '3f0f2a9e-5a0b-4f0f-9d5e-2f6f0e6f7a10';
const CLAUDE = {
  grantId: GRANT,
  name: 'Claude',
  host: 'claude.ai',
  scopes: ['read'],
  connectedAt: '2026-12-20T10:00:00.000Z',
  lastUsedAt: null,
};
const listing = (apps: unknown[]) => ({ offer: null, apps, events: [] });

let asked: Asked[];
beforeEach(() => {
  asked = fakeServer();
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const section = () => runHook(() => useConnectedApps(), undefined);

describe('useConnectedApps', () => {
  it('lists what the server holds, and is hidden where there is no such route', async () => {
    const hook = await section();
    expect(hook.now()).toMatchObject({
      view: { state: 'loading' },
      disconnecting: { phase: 'idle' },
    });
    expect(asked[0]).toMatchObject({
      path: '/api/mcp/apps',
      authorization: 'Bearer session-token',
    });
    await hook.act(() => asked[0]?.answer(200, listing([CLAUDE])));
    expect(hook.now().view).toMatchObject({ state: 'ready', apps: { apps: [{ name: 'Claude' }] } });
    for (const [status, state] of [
      [404, 'hidden'],
      [500, 'failed'],
    ] as const) {
      asked = fakeServer();
      const other = await section();
      await other.act(() => asked[0]?.answer(status, {}));
      expect(other.now().view).toEqual({ state });
    }
  });

  it('says it is disconnected only once the server has said so, then lists again', async () => {
    const hook = await section();
    await hook.act(() => asked[0]?.answer(200, listing([CLAUDE])));
    await hook.act(() => {
      hook.now().disconnect(GRANT);
    });
    expect(hook.now().disconnecting).toEqual({ phase: 'working', grantId: GRANT });
    expect(asked[1]).toMatchObject({ method: 'POST', path: '/api/mcp/apps' });
    expect(JSON.stringify(asked[1]?.body)).toContain(GRANT);
    await hook.act(() => asked[1]?.answer(200, { revoked: true }));
    expect(hook.now().disconnecting).toEqual({ phase: 'done', grantId: GRANT });
    expect(asked[2]).toMatchObject({ method: 'GET', path: '/api/mcp/apps' });
    await hook.act(() => asked[2]?.answer(200, listing([])));
    expect(hook.now().view).toMatchObject({ state: 'ready', apps: { apps: [] } });
  });

  it('keeps the list and says it failed when the disconnect did not go through', async () => {
    const hook = await section();
    await hook.act(() => asked[0]?.answer(200, listing([CLAUDE])));
    await hook.act(() => {
      hook.now().disconnect(GRANT);
    });
    await hook.act(() => asked[1]?.fail());
    expect(hook.now().disconnecting).toEqual({ phase: 'failed', grantId: GRANT });
    expect([hook.now().view.state, asked.length]).toEqual(['ready', 2]);
  });

  it('drops a listing on its way when the page is left', async () => {
    const hook = await section();
    await hook.leave();
    expect(asked[0]?.dropped()).toBe(true);
  });
});
