import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { runHook } from '@/testing/run-hook';
import { useAgentRequests } from '../use-agent-requests';
import { useReportSettlement } from '../use-report-settlement';
import { ID, ID_2, inbox, sendRequest, swapRequest, USER } from './fixtures';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

/** The page, as far as being looked at goes. */
class Page extends EventTarget {
  visibilityState = 'visible';
  show(visible: boolean) {
    this.visibilityState = visible ? 'visible' : 'hidden';
    this.dispatchEvent(new Event('visibilitychange'));
  }
}
let page: Page;
let asked: Asked[];

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
  });
  page = new Page();
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', { setTimeout, clearTimeout, setInterval, clearInterval });
  asked = fakeServer();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Running = Awaited<ReturnType<typeof signedIn>>;
const signedIn = (userId: string | null = USER) => runHook(useAgentRequests, userId);
const wait = (hook: Running, ms: number) => hook.act(() => vi.advanceTimersByTimeAsync(ms));
const ids = (hook: Running) => hook.now().inbox.rows.map(({ request }) => request.id);

/** Signed in, with the first answer already there. */
async function withInbox(body = inbox([sendRequest()])) {
  const hook = await signedIn();
  await wait(hook, 0);
  await hook.act(() => asked[0]?.answer(200, body));
  return hook;
}

describe('useAgentRequests', () => {
  it('asks nothing for nobody, and at once when someone signs in', async () => {
    const hook = await signedIn(null);
    await wait(hook, 60_000);
    expect(asked).toHaveLength(0);
    await hook.render(USER);
    await wait(hook, 0);
    expect(asked[0]).toMatchObject({ path: '/api/agent', authorization: 'Bearer session-token' });
    await hook.act(() => asked[0]?.answer(200, inbox([sendRequest()])));
    expect([ids(hook), hook.now().inbox.known]).toEqual([[ID], true]);
  });

  it('asks again every ten seconds while Claude can ask, and counts down between', async () => {
    const hook = await withInbox();
    const shownAt = hook.now().now;
    await wait(hook, 3_000);
    expect(hook.now().now - shownAt).toBe(3_000);
    await wait(hook, 6_999);
    expect(asked).toHaveLength(1);
    await wait(hook, 1);
    expect(asked).toHaveLength(2);
    await hook.act(() => asked[1]?.answer(200, inbox([swapRequest({ id: ID_2 })])));
    expect(ids(hook)).toEqual([ID_2]);
  });

  it('stops asking when nothing is connected, and stands still with nothing to count', async () => {
    const hook = await withInbox({ ...inbox([]), canAsk: false });
    const renders = hook.all.length;
    await wait(hook, 600_000);
    expect([asked.length, hook.all.length]).toEqual([1, renders]);
  });

  it('asks nothing while the page is hidden, and marks what it knew as old on return', async () => {
    const hook = await withInbox();
    await hook.act(() => {
      page.show(false);
    });
    await wait(hook, 600_000);
    expect(asked).toHaveLength(1);
    await hook.act(() => {
      page.show(true);
    });
    expect(hook.now().inbox.stale).toBe(true);
    await wait(hook, 0);
    await hook.act(() => asked[1]?.answer(200, inbox([sendRequest()])));
    expect(hook.now().inbox.stale).toBe(false);
  });

  it('waits longer after each failure, and as long as the server asks', async () => {
    const hook = await signedIn();
    await wait(hook, 0);
    await hook.act(() => asked[0]?.fail());
    await wait(hook, 19_999);
    expect(asked).toHaveLength(1);
    await wait(hook, 1);
    expect(asked).toHaveLength(2);
    await hook.act(() => asked[1]?.answer(429, {}, { 'Retry-After': '90' }));
    await wait(hook, 89_999);
    expect(asked).toHaveLength(2);
    await wait(hook, 1);
    expect(asked).toHaveLength(3);
  });

  it('drops what it showed when the server refuses, until the page is next shown', async () => {
    const hook = await withInbox();
    await wait(hook, 10_000);
    await hook.act(() => asked[1]?.answer(403, { error: 'onboarding_required' }));
    expect(ids(hook)).toEqual([]);
    await wait(hook, 600_000);
    expect(asked).toHaveLength(2);
    await hook.act(() => {
      page.show(true);
    });
    await wait(hook, 0);
    expect(asked).toHaveLength(3);
  });

  it('takes a declined request away at once, and puts it back if that failed', async () => {
    const hook = await withInbox(inbox([sendRequest(), swapRequest({ id: ID_2 })]));
    await hook.act(() => {
      hook.now().decline(ID);
    });
    expect(ids(hook)).toEqual([ID_2]);
    const decline = asked.find(({ method }) => method === 'POST');
    expect(decline).toMatchObject({
      path: `/api/agent/requests/${ID}/decline`,
      authorization: 'Bearer session-token',
    });
    await hook.act(() => decline?.fail());
    expect(hook.now().inbox.rows.find(({ request }) => request.id === ID)?.declineError).toBe(true);
  });

  it('forgets everything on signing out, late answers included', async () => {
    const hook = await withInbox();
    await hook.act(() => {
      hook.now().decline(ID);
    });
    await wait(hook, 10_000);
    await hook.render(null);
    expect([ids(hook), asked.at(-1)?.dropped()]).toEqual([[], true]);
    await hook.act(() => {
      for (const each of asked) each.fail();
    });
    expect(ids(hook)).toEqual([]);
    await wait(hook, 600_000);
    expect(asked).toHaveLength(3);
  });

  it('pauses Claude, and reads the inbox again only once that was saved', async () => {
    const hook = await withInbox();
    await hook.act(() => {
      hook.now().turnPause('pause');
    });
    expect(hook.now()).toMatchObject({ pauseWorking: true, pauseFailed: false });
    expect(asked[1]).toMatchObject({ method: 'POST', path: '/api/agent/pause' });
    await hook.act(() => asked[1]?.fail());
    expect(hook.now()).toMatchObject({ pauseWorking: false, pauseFailed: true });
    expect(asked).toHaveLength(2);
    await hook.act(() => {
      hook.now().turnPause('resume');
    });
    expect(hook.now().pauseFailed).toBe(false);
    await hook.act(() => asked[2]?.answer(200, { paused: false }));
    await wait(hook, 0);
    expect(asked[3]).toMatchObject({ method: 'GET', path: '/api/agent' });
  });
});

describe('useReportSettlement', () => {
  it('reports what one request became, once, and only for a plan this tap started', async () => {
    const told: string[] = [];
    const armed = { current: false };
    const first: { phase: string; error?: string } = { phase: 'refused', error: 'request_gone' };
    const hook = await runHook(({ phase, error }: typeof first) => {
      useReportSettlement(phase, error ?? null, armed, (settlement) => told.push(settlement));
    }, first);
    await hook.render({ phase: 'planning' });
    await hook.render({ phase: 'ready' });
    expect(told, 'nothing was armed').toEqual([]);
    armed.current = true;
    await hook.render({ phase: 'planning' });
    await hook.render({ phase: 'checking' });
    await hook.render({ phase: 'ready' });
    expect(told).toEqual(['linked']);
    await hook.render({ phase: 'planning' });
    await hook.render({ phase: 'refused', error: 'request_expired' });
    expect(told).toEqual(['linked', 'expired']);
  });
});
