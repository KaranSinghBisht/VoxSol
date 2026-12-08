import { describe, expect, it } from 'vitest';
import { ok, SIGNED_OUT, tooManyRequests, unavailable } from '@/features/auth/api-outcome';
import { activityPath, fetchActivityPage } from '../activity-api';
import { askingMore, firstPage, nextPage, type ActivityList } from '../activity-list';
import type { ActivityResponse } from '../contract';
import { receive, send, signatureOf } from './entries';

function pageOf(overrides: Partial<ActivityResponse> = {}): ActivityResponse {
  return {
    entries: [send()],
    cursor: 'abc',
    chain: 'ok',
    otherTokensSkipped: 0,
    unreadableSkipped: 0,
    ...overrides,
  };
}

const answer = (page: ActivityResponse) => ok({ kind: 'page' as const, page });

function ready(list: ActivityList) {
  if (list.phase !== 'ready') throw new Error(`expected ready, got ${list.phase}`);
  return list;
}

describe('the list on screen', () => {
  it('shows the first page, or why there is none', () => {
    expect(ready(firstPage(answer(pageOf()))).entries).toEqual([send()]);
    expect(firstPage(ok({ kind: 'not_available' }))).toEqual({ phase: 'not_available' });
    expect(firstPage(unavailable())).toEqual({ phase: 'failed', slowDown: false });
    expect(firstPage(tooManyRequests(3))).toEqual({ phase: 'failed', slowDown: true });
    expect(firstPage(SIGNED_OUT)).toEqual({ phase: 'signed_out' });
  });

  it('appends the next page, never listing an entry twice', () => {
    const later = receive('USDC', 5n, null);
    const list = askingMore(firstPage(answer(pageOf())));
    expect(ready(list).more).toBe('loading');
    const next = ready(nextPage(list, answer(pageOf({ entries: [send(), later], cursor: null }))));
    expect(next.entries).toEqual([send(), later]);
    expect(next.cursor).toBeNull();
    expect(next.more).toBe('idle');
  });

  it('keeps the list when "More" fails, and offers it again', () => {
    const list = askingMore(firstPage(answer(pageOf())));
    const failed = ready(nextPage(list, unavailable()));
    expect(failed.entries).toEqual([send()]);
    expect(failed.cursor).toBe('abc');
    expect(failed.more).toBe('failed');
    expect(nextPage(list, SIGNED_OUT)).toEqual({ phase: 'signed_out' });
  });

  it('stops "More" when the server no longer knows the cursor, keeping what is listed', () => {
    const list = askingMore(firstPage(answer(pageOf())));
    const expired = ready(nextPage(list, ok({ kind: 'expired' })));
    expect(expired.more).toBe('expired');
    expect(expired.entries).toEqual([send()]);
  });

  it('keeps a chain notice once any page raised it, and adds up what was skipped', () => {
    const first = firstPage(answer(pageOf({ chain: 'unavailable', otherTokensSkipped: 2 })));
    const second = ready(
      nextPage(first, answer(pageOf({ entries: [], chain: 'incomplete', unreadableSkipped: 1 }))),
    );
    expect(second.notices).toEqual({
      unavailable: true,
      cut: false,
      incomplete: true,
      otherTokensSkipped: 2,
      unreadableSkipped: 1,
    });
    const third = ready(nextPage(second, answer(pageOf({ entries: [], chain: 'ok' }))));
    expect(third.notices.incomplete).toBe(false);
    expect(third.notices.unavailable).toBe(true);
  });
});

describe('fetchActivityPage', () => {
  function fetchAnswering(status: number, body: unknown) {
    const paths: string[] = [];
    const fetch = (path: string) => {
      paths.push(path);
      return Promise.resolve(Response.json(body, { status }));
    };
    const deps = {
      getToken: () => Promise.resolve('token'),
      fetch: fetch as unknown as typeof globalThis.fetch,
    };
    return { deps, paths };
  }

  it('asks with the cursor as the only parameter, and checks the answer', async () => {
    const body = pageOf({ entries: [send({ signature: signatureOf(9) })] });
    const { deps, paths } = fetchAnswering(200, body);
    const outcome = await fetchActivityPage('a-b_c', new AbortController().signal, deps);
    expect(outcome).toEqual(answer(body));
    expect(paths).toEqual(['/api/activity?cursor=a-b_c']);
    expect(activityPath(null)).toBe('/api/activity');
  });

  it('refuses an answer that is not a page, such as one carrying a full address field it should not', async () => {
    const { deps } = fetchAnswering(200, { ...pageOf(), wallet: 'x' });
    expect((await fetchActivityPage(null, new AbortController().signal, deps)).kind).toBe(
      'unavailable',
    );
  });

  it('reads "not configured" as not available, and other failures as failures', async () => {
    const notConfigured = fetchAnswering(503, { error: 'not_configured' });
    expect(await fetchActivityPage(null, new AbortController().signal, notConfigured.deps)).toEqual(
      ok({ kind: 'not_available' }),
    );
    const expired = fetchAnswering(410, { error: 'cursor_expired' });
    expect(await fetchActivityPage('abc', new AbortController().signal, expired.deps)).toEqual(
      ok({ kind: 'expired' }),
    );
    const outage = fetchAnswering(503, { error: 'unavailable' });
    expect((await fetchActivityPage(null, new AbortController().signal, outage.deps)).kind).toBe(
      'unavailable',
    );
  });
});
