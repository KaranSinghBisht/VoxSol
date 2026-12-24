import { describe, expect, it, vi } from 'vitest';
import { ok, SIGNED_OUT, unavailable } from '@/features/auth/api-outcome';
import { isSafeRedirect, openRequest, sendDecision, type ConsentScreen } from '../consent-api';
import { consentStep, grantedScopes, START } from '../consent-flow';
import { TOOLS } from '../../server/tools/registry';
import { READ_LINES } from '../read-lines';
import {
  requestFromFragment,
  sessionRequestMemory,
  takeRequest,
  type FragmentRequest,
} from '../request-fragment';

const HANDLE = `vxs_rq_${'A'.repeat(43)}`;
const REQUEST: FragmentRequest = {
  client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  scope: 'read',
  state: 'claude-state-1',
};
const FRAGMENT = `#${new URLSearchParams({ ...REQUEST }).toString()}`;
const SCREEN: ConsentScreen = {
  client: { host: 'claude.ai', name: 'Claude' },
  redirectHost: 'claude.ai',
  loopback: false,
  offered: ['read'],
  downgraded: false,
};

/** API deps whose fetch answers once with `status` and `body`, recording the request. */
function answering(status: number, body: unknown) {
  const fetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(Response.json(body, { status })),
  );
  return {
    fetch: fetch as unknown as typeof globalThis.fetch,
    calls: fetch.mock.calls,
    getToken: () => Promise.resolve('privy-token'),
  };
}

function storage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
    removeItem: (key: string) => {
      items.delete(key);
    },
  };
}

describe('the request in the fragment', () => {
  it('is read with its three required parts, each bounded, and nothing else', () => {
    expect(requestFromFragment(FRAGMENT)).toEqual(REQUEST);
    expect(requestFromFragment(`${FRAGMENT}&resource=https://evil.example`)).toEqual(REQUEST);
    const withoutChallenge = new URLSearchParams(FRAGMENT.slice(1));
    withoutChallenge.delete('code_challenge');
    expect(requestFromFragment(withoutChallenge.toString())).toBeNull();
    const overlong = new URLSearchParams(FRAGMENT.slice(1));
    overlong.set('state', 'x'.repeat(513));
    expect(requestFromFragment(overlong.toString())).toBeNull();
    expect(requestFromFragment('')).toBeNull();
  });

  it('waits in session storage through a sign-in, and a fresh fragment replaces it', () => {
    const memory = sessionRequestMemory(storage());
    expect(takeRequest(FRAGMENT, memory)).toEqual(REQUEST);
    expect(takeRequest('', memory)).toEqual(REQUEST);
    const next = { ...REQUEST, state: 'another' };
    expect(takeRequest(`#${new URLSearchParams({ ...next }).toString()}`, memory)).toEqual(next);
    memory.clear();
    expect(takeRequest('', memory)).toBeNull();
  });
});

describe('the request when session storage is full', () => {
  it('is still the one on this page', () => {
    const full = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
    const memory = sessionRequestMemory({ ...storage(), setItem: full });
    expect(takeRequest(FRAGMENT, memory)).toEqual(REQUEST);
  });
});

describe('the consent calls', () => {
  it('open the request, and accept only a client name from the compiled list', async () => {
    const deps = answering(200, { ...SCREEN, request: HANDLE });
    const outcome = await openRequest(REQUEST, new AbortController().signal, deps);
    expect(outcome).toEqual(ok({ kind: 'screen', screen: SCREEN, handle: HANDLE }));
    expect(deps.calls[0]?.[0]).toBe('/api/mcp/consent/open');
    expect(JSON.parse(deps.calls[0]?.[1]?.body as string)).toEqual(REQUEST);
    const named = answering(200, {
      ...SCREEN,
      request: HANDLE,
      client: { host: 'evil.example', name: 'Evil' },
    });
    expect(await openRequest(REQUEST, new AbortController().signal, named)).toEqual(unavailable());
  });

  it('tell a forged request, too many waiting and a missing first use apart from a fault', async () => {
    const signal = new AbortController().signal;
    const cases = [
      [400, 'request_invalid', 'invalid'],
      [409, 'too_many_waiting', 'too_many'],
      [403, 'onboarding_required', 'onboarding'],
    ] as const;
    for (const [status, error, kind] of cases) {
      expect(await openRequest(REQUEST, signal, answering(status, { error }))).toEqual(
        ok({ kind }),
      );
    }
    expect(await openRequest(REQUEST, signal, answering(500, {}))).toMatchObject({
      kind: 'unavailable',
    });
  });

  it('reads a deletion as deleting when the page opens', async () => {
    const signal = new AbortController().signal;
    expect(
      await openRequest(REQUEST, signal, answering(409, { error: 'deletion_requested' })),
    ).toEqual(ok({ kind: 'deleting' }));
  });

  it('approve read only, and follow only an https or loopback redirect', async () => {
    const signal = new AbortController().signal;
    const deps = answering(200, { redirect: 'https://claude.ai/api/mcp/auth_callback?code=c' });
    expect(await sendDecision(HANDLE, true, signal, deps)).toEqual(
      ok({ kind: 'redirect', url: 'https://claude.ai/api/mcp/auth_callback?code=c' }),
    );
    expect(JSON.parse(deps.calls[0]?.[1]?.body as string)).toEqual({
      request: HANDLE,
      approve: true,
      scopes: ['read'],
    });
    const script = answering(200, { redirect: 'javascript:alert(1)' });
    expect(await sendDecision(HANDLE, true, signal, script)).toEqual(unavailable());
    const gone = answering(404, { error: 'request_unknown' });
    expect(await sendDecision(HANDLE, true, signal, gone)).toEqual(ok({ kind: 'unknown' }));
    expect(isSafeRedirect('http://localhost:3118/callback?code=c')).toBe(true);
    expect(isSafeRedirect('http://evil.example/callback')).toBe(false);
  });

  it('reads a deletion as deleting when the user decides', async () => {
    const signal = new AbortController().signal;
    const deleting = answering(409, { error: 'deletion_requested' });
    expect(await sendDecision(HANDLE, true, signal, deleting)).toEqual(ok({ kind: 'deleting' }));
  });
});

describe('what the page says an app can read', () => {
  it('has a line for every tool that reads', () => {
    const reading = TOOLS.filter((tool) => tool.scope === 'read').map((tool) => tool.name);
    expect(Object.keys(READ_LINES).sort()).toEqual(reading.sort());
  });
});

describe('the consent flow', () => {
  const screen = consentStep(START, {
    type: 'opened',
    outcome: ok({ kind: 'screen', screen: SCREEN, handle: HANDLE }),
  });

  it('waits on the screen for an explicit tap, which counts once', () => {
    expect(screen).toEqual({
      phase: 'screen',
      screen: SCREEN,
      handle: HANDLE,
      alsoAsk: false,
    });
    const deciding = consentStep(screen, { type: 'decide', approve: true });
    expect(deciding).toEqual({
      phase: 'deciding',
      screen: SCREEN,
      handle: HANDLE,
      approve: true,
      alsoAsk: false,
    });
    expect(consentStep(deciding, { type: 'decide', approve: false })).toBe(deciding);
    const leaving = consentStep(deciding, {
      type: 'decided',
      outcome: ok({ kind: 'redirect', url: 'https://claude.ai/cb' }),
    });
    expect(leaving).toMatchObject({ phase: 'leaving', approve: true, url: 'https://claude.ai/cb' });
  });

  it('says why a request could not be opened, and retries a fault', () => {
    for (const kind of ['invalid', 'too_many', 'onboarding', 'deleting'] as const) {
      expect(consentStep(START, { type: 'opened', outcome: ok({ kind }) })).toEqual({
        phase: kind,
      });
    }
    const failed = consentStep(START, { type: 'opened', outcome: SIGNED_OUT });
    expect(failed).toEqual({ phase: 'failed' });
    expect(consentStep(failed, { type: 'retry' })).toBe(START);
    const deciding = consentStep(screen, { type: 'decide', approve: false });
    expect(consentStep(deciding, { type: 'decided', outcome: ok({ kind: 'unknown' }) })).toEqual({
      phase: 'unknown',
    });
  });

  it('ticks propose only when it was offered, and an untick is not granted', () => {
    const offered: ConsentScreen = { ...SCREEN, offered: ['read', 'propose'] };
    const opened = consentStep(START, {
      type: 'opened',
      outcome: ok({ kind: 'screen', screen: offered, handle: HANDLE }),
    });
    expect(opened).toMatchObject({ phase: 'screen', alsoAsk: true });
    const cleared = consentStep(opened, { type: 'setAsk', alsoAsk: false });
    expect(cleared).toMatchObject({ phase: 'screen', alsoAsk: false });
    expect(consentStep(cleared, { type: 'decide', approve: true })).toMatchObject({
      phase: 'deciding',
      alsoAsk: false,
    });
    expect(grantedScopes(offered.offered, false)).toEqual(['read']);
    expect(grantedScopes(offered.offered, true)).toEqual(['read', 'propose']);
    expect(grantedScopes(SCREEN.offered, true)).toEqual(['read']);
    const readOnly = consentStep(START, {
      type: 'opened',
      outcome: ok({ kind: 'screen', screen: SCREEN, handle: HANDLE }),
    });
    expect(consentStep(readOnly, { type: 'setAsk', alsoAsk: true })).toMatchObject({
      phase: 'screen',
      alsoAsk: false,
    });
  });
});
