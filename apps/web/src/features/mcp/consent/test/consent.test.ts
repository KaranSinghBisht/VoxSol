import { describe, expect, it, vi } from 'vitest';
import { ok, SIGNED_OUT, unavailable } from '@/features/auth/api-outcome';
import { fetchDetails, isSafeRedirect, sendDecision, type ConsentScreen } from '../consent-api';
import { consentStep, START } from '../consent-flow';
import { handleFromFragment, sessionHandleMemory, takeHandle } from '../request-handle';

const HANDLE = `vxs_rq_${'A'.repeat(43)}`;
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

describe('the request handle', () => {
  it('is read from the fragment only in its exact shape', () => {
    expect(handleFromFragment(`#request=${HANDLE}`)).toBe(HANDLE);
    expect(handleFromFragment(`#request=${HANDLE}x`)).toBeNull();
    expect(handleFromFragment('#request=<script>')).toBeNull();
    expect(handleFromFragment('')).toBeNull();
  });

  it('waits in session storage through a sign-in, and a fresh fragment replaces it', () => {
    const memory = sessionHandleMemory(storage());
    expect(takeHandle(`#request=${HANDLE}`, memory)).toBe(HANDLE);
    expect(takeHandle('', memory)).toBe(HANDLE);
    const next = `vxs_rq_${'B'.repeat(43)}`;
    expect(takeHandle(`#request=${next}`, memory)).toBe(next);
    memory.clear();
    expect(takeHandle('', memory)).toBeNull();
  });
});

describe('the consent calls', () => {
  it('read a screen naming only a client from the compiled list', async () => {
    const deps = answering(200, SCREEN);
    const outcome = await fetchDetails(HANDLE, new AbortController().signal, deps);
    expect(outcome).toEqual(ok({ kind: 'screen', screen: SCREEN }));
    expect(deps.calls[0]?.[0]).toBe('/api/mcp/consent/details');
    const named = answering(200, { ...SCREEN, client: { host: 'evil.example', name: 'Evil' } });
    expect(await fetchDetails(HANDLE, new AbortController().signal, named)).toEqual(unavailable());
  });

  it('tell an expired request and a missing first use apart from a fault', async () => {
    const signal = new AbortController().signal;
    expect(
      await fetchDetails(HANDLE, signal, answering(404, { error: 'request_unknown' })),
    ).toEqual(ok({ kind: 'unknown' }));
    const onboarding = answering(403, { error: 'onboarding_required' });
    expect(await fetchDetails(HANDLE, signal, onboarding)).toEqual(ok({ kind: 'onboarding' }));
    expect(await fetchDetails(HANDLE, signal, answering(500, {}))).toMatchObject({
      kind: 'unavailable',
    });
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
    expect(isSafeRedirect('http://localhost:3118/callback?code=c')).toBe(true);
    expect(isSafeRedirect('http://evil.example/callback')).toBe(false);
  });
});

describe('the consent flow', () => {
  const screen = consentStep(START, {
    type: 'details',
    outcome: ok({ kind: 'screen', screen: SCREEN }),
  });

  it('waits on the screen for an explicit tap, which counts once', () => {
    expect(screen).toEqual({ phase: 'screen', screen: SCREEN });
    const deciding = consentStep(screen, { type: 'decide', approve: true });
    expect(deciding).toEqual({ phase: 'deciding', screen: SCREEN, approve: true });
    expect(consentStep(deciding, { type: 'decide', approve: false })).toBe(deciding);
    const leaving = consentStep(deciding, {
      type: 'decided',
      outcome: ok({ kind: 'redirect', url: 'https://claude.ai/cb' }),
    });
    expect(leaving).toMatchObject({ phase: 'leaving', approve: true, url: 'https://claude.ai/cb' });
  });

  it('says when the request is gone, asks for first use, and retries a fault', () => {
    expect(consentStep(START, { type: 'details', outcome: ok({ kind: 'unknown' }) })).toEqual({
      phase: 'unknown',
    });
    expect(consentStep(START, { type: 'details', outcome: ok({ kind: 'onboarding' }) })).toEqual({
      phase: 'onboarding',
    });
    const failed = consentStep(START, { type: 'details', outcome: SIGNED_OUT });
    expect(failed).toEqual({ phase: 'failed' });
    expect(consentStep(failed, { type: 'retry' })).toBe(START);
    const deciding = consentStep(screen, { type: 'decide', approve: false });
    expect(consentStep(deciding, { type: 'decided', outcome: ok({ kind: 'unknown' }) })).toEqual({
      phase: 'unknown',
    });
  });
});
