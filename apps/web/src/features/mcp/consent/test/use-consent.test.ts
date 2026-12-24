import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { runHook } from '@/testing/run-hook';
import type { FragmentRequest } from '../request-fragment';
import { useConsent } from '../use-consent';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

const HANDLE = `vxs_rq_${'A'.repeat(43)}`;
const REQUEST: FragmentRequest = {
  client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
};
const OPENED = {
  client: { host: 'claude.ai', name: 'Claude' },
  redirectHost: 'claude.ai',
  loopback: false,
  offered: ['read', 'propose'],
  downgraded: false,
  request: HANDLE,
};
const BACK = 'https://claude.ai/api/mcp/auth_callback?code=abc';

const clear = vi.fn();
const assign = vi.fn();
let asked: Asked[];

beforeEach(() => {
  vi.clearAllMocks();
  asked = fakeServer();
  vi.stubGlobal('window', { location: { assign } });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const memory = { read: () => null, write: () => undefined, clear };
const opening = () => runHook(() => useConsent(REQUEST, memory), undefined);

async function onScreen() {
  const hook = await opening();
  await hook.act(() => asked[0]?.answer(200, OPENED));
  return hook;
}

describe('useConsent', () => {
  it('has the server check the request before it shows anything', async () => {
    const hook = await opening();
    expect(hook.now().state.phase).toBe('loading');
    expect(asked[0]).toMatchObject({
      method: 'POST',
      path: '/api/mcp/consent/open',
      authorization: 'Bearer session-token',
      body: REQUEST,
    });
    await hook.act(() => asked[0]?.answer(200, OPENED));
    expect(hook.now().state).toMatchObject({ phase: 'screen', alsoAsk: true });
    expect(asked, 'nothing is decided without a tap').toHaveLength(1);
  });

  it('sends one Allow with what was ticked, then forgets the request and goes back', async () => {
    const hook = await onScreen();
    await hook.act(() => {
      hook.now().decide(true);
    });
    await hook.act(() => {
      hook.now().decide(true);
    });
    expect(asked).toHaveLength(2);
    expect(asked[1]).toMatchObject({
      path: '/api/mcp/consent',
      authorization: 'Bearer session-token',
      body: { request: HANDLE, approve: true, scopes: ['read', 'propose'] },
    });
    expect([clear, assign].map((each) => each.mock.calls.length)).toEqual([0, 0]);
    await hook.act(() => asked[1]?.answer(200, { redirect: BACK }));
    expect(clear).toHaveBeenCalledTimes(1);
    expect(assign.mock.calls).toEqual([[BACK]]);
  });

  it('grants reading alone when asking was unticked, and nothing on Deny', async () => {
    const reading = await onScreen();
    await reading.act(() => {
      reading.now().setAsk(false);
    });
    await reading.act(() => {
      reading.now().decide(true);
    });
    expect(asked[1]?.body).toEqual({ request: HANDLE, approve: true, scopes: ['read'] });
    asked = fakeServer();
    const denied = await onScreen();
    await denied.act(() => {
      denied.now().decide(false);
    });
    expect(asked[1]?.body).toEqual({ request: HANDLE, approve: false, scopes: [] });
  });

  it('keeps the request through a failure, so a retry opens it again', async () => {
    const hook = await onScreen();
    await hook.act(() => {
      hook.now().decide(true);
    });
    await hook.act(() => asked[1]?.fail());
    expect([hook.now().state.phase, clear.mock.calls.length]).toEqual(['failed', 0]);
    await hook.act(() => {
      hook.now().retry();
    });
    expect(asked[2]?.path).toBe('/api/mcp/consent/open');
  });

  it('forgets a request the server refused or no longer knows, and goes nowhere', async () => {
    const forged = await opening();
    await forged.act(() => asked[0]?.answer(400, { error: 'request_invalid' }));
    expect([forged.now().state.phase, clear.mock.calls.length]).toEqual(['invalid', 1]);
    asked = fakeServer();
    const expired = await onScreen();
    await expired.act(() => {
      expired.now().decide(true);
    });
    await expired.act(() => asked[1]?.answer(404, { error: 'request_unknown' }));
    expect([expired.now().state.phase, clear.mock.calls.length]).toEqual(['unknown', 2]);
    expect(assign).not.toHaveBeenCalled();
  });

  it('never follows a script address, even from the server', async () => {
    const hook = await onScreen();
    await hook.act(() => {
      hook.now().decide(true);
    });
    await hook.act(() => asked[1]?.answer(200, { redirect: 'javascript:alert(1)' }));
    expect([hook.now().state.phase, assign.mock.calls.length]).toEqual(['failed', 0]);
  });

  it('lets a tap stand when the page is left, but not a request still being opened', async () => {
    const left = await opening();
    await left.leave();
    expect(asked[0]?.dropped()).toBe(true);
    asked = fakeServer();
    const tapped = await onScreen();
    await tapped.act(() => {
      tapped.now().decide(true);
    });
    await tapped.leave();
    expect(asked[1]?.dropped()).toBe(false);
  });
});
