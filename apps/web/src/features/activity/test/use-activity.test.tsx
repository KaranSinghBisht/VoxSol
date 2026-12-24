import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionReportsProvider, useSessionReports } from '@/features/auth/session-reports';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { runHook } from '@/testing/run-hook';
import type { ActivityEntry } from '../contract';
import { useActivity } from '../use-activity';
import { receive, send } from './entries';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

const ASHA = 'did:privy:asha';
const NEWEST = send();
const OLDER = receive('SOL', 1_000n, null);
let asked: Asked[];

beforeEach(() => {
  asked = fakeServer();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function page(entries: readonly ActivityEntry[], cursor: string | null) {
  return { entries, cursor, chain: 'ok', otherTokensSkipped: 0, unreadableSkipped: 0 };
}

function section() {
  return runHook(
    (userId: string) => ({ ...useActivity(userId), refused: useSessionReports().refusedUserId }),
    ASHA as string,
    (screen) => <SessionReportsProvider userId={ASHA}>{screen}</SessionReportsProvider>,
  );
}

const signatures = (list: {
  readonly phase: string;
  readonly entries?: readonly ActivityEntry[];
}) => list.entries?.map(({ signature }) => signature);

describe('useActivity', () => {
  it('loads the newest page once, then the next one from where it stopped', async () => {
    const hook = await section();
    await hook.render(ASHA);
    expect(asked.map(({ path }) => path)).toEqual(['/api/activity']);
    expect(asked[0]?.authorization).toBe('Bearer session-token');
    expect(hook.now().list).toEqual({ phase: 'loading' });
    await hook.act(() => asked[0]?.answer(200, page([NEWEST], 'after-1')));
    expect(hook.now().list).toMatchObject({ phase: 'ready', more: 'idle' });
    await hook.act(() => {
      hook.now().more();
    });
    expect(asked[1]?.path).toBe('/api/activity?cursor=after-1');
    expect(hook.now().list).toMatchObject({ phase: 'ready', more: 'loading' });
    // A second press while a page is on its way asks for nothing more.
    await hook.act(() => {
      hook.now().more();
    });
    expect(asked).toHaveLength(2);
    await hook.act(() => asked[1]?.answer(200, page([NEWEST, OLDER], null)));
    expect(signatures(hook.now().list)).toEqual([NEWEST.signature, OLDER.signature]);
    await hook.act(() => {
      hook.now().more();
    });
    expect(asked, 'there is no page after the last').toHaveLength(2);
  });

  it('starts again from the newest on reload, dropping whatever was on its way', async () => {
    const hook = await section();
    await hook.act(() => asked[0]?.answer(200, page([OLDER], 'after-1')));
    await hook.act(() => {
      hook.now().more();
    });
    await hook.act(() => {
      hook.now().reload();
    });
    expect([asked[1]?.dropped(), asked[2]?.path]).toEqual([true, '/api/activity']);
    expect(hook.now().list).toEqual({ phase: 'loading' });
    await hook.act(() => asked[2]?.answer(200, page([NEWEST, OLDER], null)));
    expect(signatures(hook.now().list)).toEqual([NEWEST.signature, OLDER.signature]);
  });

  it('keeps the list when a further page fails, so it can be asked for again', async () => {
    const hook = await section();
    await hook.act(() => asked[0]?.answer(200, page([NEWEST], 'after-1')));
    await hook.act(() => {
      hook.now().more();
    });
    await hook.act(() => asked[1]?.fail());
    expect(hook.now().list).toMatchObject({ more: 'failed', entries: [NEWEST] });
    await hook.act(() => {
      hook.now().more();
    });
    expect(asked[2]?.path).toBe('/api/activity?cursor=after-1');
  });

  it('says so to the session panel when the server refuses, on any page', async () => {
    const hook = await section();
    await hook.act(() => asked[0]?.answer(200, page([NEWEST], 'after-1')));
    expect(hook.now().refused).toBeNull();
    await hook.act(() => {
      hook.now().more();
    });
    await hook.act(() => asked[1]?.answer(401, {}));
    expect(hook.now()).toMatchObject({ list: { phase: 'signed_out' }, refused: ASHA });
  });

  it('never shows one person’s list to the next', async () => {
    const hook = await section();
    await hook.act(() => asked[0]?.answer(200, page([NEWEST], null)));
    await hook.render('did:privy:ravi');
    expect(hook.now().list).toEqual({ phase: 'loading' });
    await hook.leave();
    expect(asked[1]?.dropped()).toBe(true);
  });
});
