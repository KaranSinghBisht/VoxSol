import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { runHook } from '@/testing/run-hook';
import { SIGNED_OUT } from '../api-outcome';
import { SessionReportsProvider, useSessionReports } from '../session-reports';
import { useServerSession } from '../use-server-session';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

const ASHA = 'did:privy:asha';
const RAVI = 'did:privy:ravi';
let asked: Asked[];

beforeEach(() => {
  asked = fakeServer();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The session panel's hook, with the reports every other call shares. */
function panel(first: string | undefined) {
  return runHook(
    (userId: string | undefined) => ({ ...useServerSession(userId), reports: useSessionReports() }),
    first,
    (screen) => <SessionReportsProvider userId={first}>{screen}</SessionReportsProvider>,
  );
}

describe('useServerSession', () => {
  it('asks nothing until someone is signed in, then once, with their token', async () => {
    const hook = await panel(undefined);
    expect([hook.now().state, asked.length]).toEqual(['checking', 0]);
    await hook.render(ASHA);
    await hook.render(ASHA);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ path: '/api/me', authorization: 'Bearer session-token' });
    await hook.act(() => asked[0]?.answer(200, { userId: ASHA }));
    expect(hook.now().state).toBe('verified');
  });

  it('ends the session when the server refuses it, or says it is someone else’s', async () => {
    for (const [status, body] of [
      [401, { error: 'unauthorized' }],
      [200, { userId: RAVI }],
    ] as const) {
      asked = fakeServer();
      const hook = await panel(ASHA);
      await hook.act(() => asked[0]?.answer(status, body));
      expect(hook.now().state).toBe('signed-out');
      expect(hook.now().reports.refusedUserId).toBe(ASHA);
    }
  });

  it('ends the session when any other call was refused, though this check passed', async () => {
    const hook = await panel(ASHA);
    await hook.act(() => asked[0]?.answer(200, { userId: ASHA }));
    await hook.act(() => {
      hook.now().reports.report(ASHA, SIGNED_OUT);
    });
    expect(hook.now().state).toBe('signed-out');
  });

  it('asks again on "Try again", and shows that it is', async () => {
    const hook = await panel(ASHA);
    await hook.act(() => asked[0]?.fail());
    expect(hook.now().state).toBe('unavailable');
    await hook.act(() => {
      hook.now().retry();
    });
    expect([hook.now().state, asked.length]).toEqual(['retrying', 2]);
    await hook.act(() => asked[1]?.answer(200, { userId: ASHA }));
    expect(hook.now().state).toBe('verified');
  });

  it('asks again by itself once, only after the wait the server asked for', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const hook = await panel(ASHA);
    await hook.act(() => asked[0]?.answer(503, {}, { 'Retry-After': '30' }));
    await hook.act(() => vi.advanceTimersByTime(29_999));
    expect(asked).toHaveLength(1);
    await hook.act(() => vi.advanceTimersByTime(1));
    expect(asked).toHaveLength(2);
    await hook.act(() => asked[1]?.answer(503, {}, { 'Retry-After': '30' }));
    await hook.act(() => vi.advanceTimersByTime(600_000));
    expect([hook.now().state, asked.length]).toEqual(['unavailable', 2]);
  });

  it('drops the answer about someone who has since left', async () => {
    const hook = await panel(ASHA);
    await hook.render(RAVI);
    expect(asked.map((each) => each.dropped())).toEqual([true, false]);
    await hook.act(() => asked[0]?.answer(401, {}));
    expect(hook.now().state).toBe('checking');
    await hook.act(() => asked[1]?.answer(200, { userId: RAVI }));
    expect(hook.now().state).toBe('verified');
    await hook.leave();
  });
});
