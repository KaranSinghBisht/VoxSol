import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionReportsProvider, useSessionReports } from '@/features/auth/session-reports';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { runHook } from '@/testing/run-hook';
import type { ActivityEntry } from '../contract';
import { createActivityMemory } from '../activity-list';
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

function section(memory = createActivityMemory(ASHA)) {
  return runHook(
    (userId: string) => ({
      ...useActivity(userId, memory),
      refused: useSessionReports().refusedUserId,
    }),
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
    // The old list stays meanwhile, and nothing is added to it.
    expect(hook.now()).toMatchObject({
      refreshing: true,
      list: { entries: [OLDER], more: 'idle' },
    });
    await hook.act(() => {
      hook.now().more();
    });
    expect(asked).toHaveLength(3);
    await hook.act(() => asked[2]?.answer(200, page([NEWEST, OLDER], null)));
    expect(hook.now().refreshing).toBe(false);
    expect(signatures(hook.now().list)).toEqual([NEWEST.signature, OLDER.signature]);
  });

  it('shows the list seen last when it is opened again, until the new one is here', async () => {
    const memory = createActivityMemory(ASHA);
    const first = await section(memory);
    await first.act(() => asked[0]?.answer(200, page([OLDER], 'after-1')));
    await first.leave();
    const again = await section(memory);
    expect(again.now()).toMatchObject({ refreshing: true, list: { entries: [OLDER] } });
    expect(asked[1]?.path).toBe('/api/activity');
    await again.act(() => asked[1]?.answer(200, page([NEWEST, OLDER], null)));
    expect(again.now().refreshing).toBe(false);
    expect(signatures(again.now().list)).toEqual([NEWEST.signature, OLDER.signature]);
  });

  it('says so when the new list does not come, and forgets the old one', async () => {
    const memory = createActivityMemory(ASHA);
    const hook = await section(memory);
    await hook.act(() => asked[0]?.answer(200, page([OLDER], null)));
    await hook.act(() => {
      hook.now().reload();
    });
    await hook.act(() => asked[1]?.fail());
    expect(hook.now()).toMatchObject({ refreshing: false, list: { phase: 'failed' } });
    expect(memory.last()).toBeNull();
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

  it('never shows one person’s remembered list to the next', async () => {
    const memory = createActivityMemory('did:privy:ravi');
    memory.keep({
      phase: 'ready',
      entries: [NEWEST],
      cursor: null,
      notices: {
        unavailable: false,
        cut: false,
        incomplete: false,
        otherTokensSkipped: 0,
        unreadableSkipped: 0,
      },
      more: 'idle',
    });
    const hook = await section(memory);
    expect(hook.now().list).toEqual({ phase: 'loading' });
  });
});
