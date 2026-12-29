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
let all: Asked[];
/** The pages asked for, and the first looks: tests answer them in any order. */
const pages = () => all.filter(({ path }) => !path.endsWith('?only=ledger'));
const looks = () => all.filter(({ path }) => path.endsWith('?only=ledger'));

beforeEach(() => {
  all = fakeServer();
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
    expect(pages().map(({ path }) => path)).toEqual(['/api/activity']);
    expect(pages()[0]?.authorization).toBe('Bearer session-token');
    expect(hook.now().list).toEqual({ phase: 'loading' });
    await hook.act(() => pages()[0]?.answer(200, page([NEWEST], 'after-1')));
    expect(hook.now().list).toMatchObject({ phase: 'ready', more: 'idle' });
    await hook.act(() => {
      hook.now().more();
    });
    expect(pages()[1]?.path).toBe('/api/activity?cursor=after-1');
    expect(hook.now().list).toMatchObject({ phase: 'ready', more: 'loading' });
    // A second press while a page is on its way asks for nothing more.
    await hook.act(() => {
      hook.now().more();
    });
    expect(pages()).toHaveLength(2);
    await hook.act(() => pages()[1]?.answer(200, page([NEWEST, OLDER], null)));
    expect(signatures(hook.now().list)).toEqual([NEWEST.signature, OLDER.signature]);
    await hook.act(() => {
      hook.now().more();
    });
    expect(pages(), 'there is no page after the last').toHaveLength(2);
  });

  it('starts again from the newest on reload, dropping whatever was on its way', async () => {
    const hook = await section();
    await hook.act(() => pages()[0]?.answer(200, page([OLDER], 'after-1')));
    await hook.act(() => {
      hook.now().more();
    });
    await hook.act(() => {
      hook.now().reload();
    });
    expect([pages()[1]?.dropped(), pages()[2]?.path]).toEqual([true, '/api/activity']);
    // The old list stays meanwhile, and nothing is added to it.
    expect(hook.now()).toMatchObject({
      refreshing: true,
      list: { entries: [OLDER], more: 'idle' },
    });
    await hook.act(() => {
      hook.now().more();
    });
    expect(pages()).toHaveLength(3);
    await hook.act(() => pages()[2]?.answer(200, page([NEWEST, OLDER], null)));
    expect(hook.now().refreshing).toBe(false);
    expect(signatures(hook.now().list)).toEqual([NEWEST.signature, OLDER.signature]);
  });

  it('shows the list seen last when it is opened again, until the new one is here', async () => {
    const memory = createActivityMemory(ASHA);
    const first = await section(memory);
    await first.act(() => pages()[0]?.answer(200, page([OLDER], 'after-1')));
    await first.leave();
    const again = await section(memory);
    expect(again.now()).toMatchObject({ refreshing: true, list: { entries: [OLDER] } });
    expect(pages()[1]?.path).toBe('/api/activity');
    await again.act(() => pages()[1]?.answer(200, page([NEWEST, OLDER], null)));
    expect(again.now().refreshing).toBe(false);
    expect(signatures(again.now().list)).toEqual([NEWEST.signature, OLDER.signature]);
  });

  it('says so when the new list does not come, and forgets the old one', async () => {
    const memory = createActivityMemory(ASHA);
    const hook = await section(memory);
    await hook.act(() => pages()[0]?.answer(200, page([OLDER], null)));
    await hook.act(() => {
      hook.now().reload();
    });
    await hook.act(() => pages()[1]?.fail());
    expect(hook.now()).toMatchObject({ refreshing: false, list: { phase: 'failed' } });
    expect(memory.last()).toBeNull();
  });

  it('keeps the list when a further page fails, so it can be asked for again', async () => {
    const hook = await section();
    await hook.act(() => pages()[0]?.answer(200, page([NEWEST], 'after-1')));
    await hook.act(() => {
      hook.now().more();
    });
    await hook.act(() => pages()[1]?.fail());
    expect(hook.now().list).toMatchObject({ more: 'failed', entries: [NEWEST] });
    await hook.act(() => {
      hook.now().more();
    });
    expect(pages()[2]?.path).toBe('/api/activity?cursor=after-1');
  });

  it('says so to the session panel when the server refuses, on any page', async () => {
    const hook = await section();
    await hook.act(() => pages()[0]?.answer(200, page([NEWEST], 'after-1')));
    expect(hook.now().refused).toBeNull();
    await hook.act(() => {
      hook.now().more();
    });
    await hook.act(() => pages()[1]?.answer(401, {}));
    expect(hook.now()).toMatchObject({ list: { phase: 'signed_out' }, refused: ASHA });
  });

  it('never shows one person’s list to the next', async () => {
    const hook = await section();
    await hook.act(() => pages()[0]?.answer(200, page([NEWEST], null)));
    await hook.render('did:privy:ravi');
    expect(hook.now().list).toEqual({ phase: 'loading' });
    await hook.leave();
    expect(pages()[1]?.dropped()).toBe(true);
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

describe('the first look', () => {
  const look = (entries: readonly ActivityEntry[]) => ({ ...page(entries, null), chain: 'later' });

  it('shows what VoxSol recorded at once, and the whole page when it is here', async () => {
    const hook = await section();
    expect(looks()).toHaveLength(1);
    await hook.act(() => looks()[0]?.answer(200, look([NEWEST])));
    expect(hook.now()).toMatchObject({
      early: true,
      refreshing: true,
      list: { entries: [NEWEST], cursor: null },
    });
    await hook.act(() => pages()[0]?.answer(200, page([OLDER, NEWEST], 'after-1')));
    expect(hook.now()).toMatchObject({ early: false, refreshing: false });
    expect(signatures(hook.now().list)).toEqual([OLDER.signature, NEWEST.signature]);
  });

  it('never replaces the whole page, however late it comes', async () => {
    const hook = await section();
    await hook.act(() => pages()[0]?.answer(200, page([OLDER, NEWEST], null)));
    await hook.act(() => looks()[0]?.answer(200, look([NEWEST])));
    expect(hook.now().early).toBe(false);
    expect(signatures(hook.now().list)).toEqual([OLDER.signature, NEWEST.signature]);
  });

  it('never says there is nothing: money may have arrived', async () => {
    const hook = await section();
    await hook.act(() => looks()[0]?.answer(200, look([])));
    expect(hook.now().list).toEqual({ phase: 'loading' });
  });

  it('says nothing when it fails: the page is still on its way', async () => {
    const hook = await section();
    await hook.act(() => looks()[0]?.answer(429, { error: 'rate_limited' }));
    expect(hook.now().list).toEqual({ phase: 'loading' });
  });

  it('gives way to a page that failed, and is not remembered as the list', async () => {
    const memory = createActivityMemory(ASHA);
    const hook = await section(memory);
    await hook.act(() => looks()[0]?.answer(200, look([NEWEST])));
    expect(memory.last()).toBeNull();
    await hook.act(() => pages()[0]?.fail());
    expect(hook.now()).toMatchObject({ early: false, list: { phase: 'failed' } });
  });

  it('is not asked for when a list is already on screen', async () => {
    const memory = createActivityMemory(ASHA);
    const hook = await section(memory);
    await hook.act(() => pages()[0]?.answer(200, page([OLDER], null)));
    await hook.act(() => {
      hook.now().reload();
    });
    await hook.leave();
    await section(memory);
    expect([pages().length, looks().length]).toEqual([3, 1]);
  });
});
