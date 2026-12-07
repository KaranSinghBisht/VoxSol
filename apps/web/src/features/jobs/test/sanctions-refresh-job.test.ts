import type { Db } from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import type { WarningsMemory } from '@/features/screening/server/postgres-store';
import type { RefreshOutcome, RefreshWarning } from '@/features/screening/server/refresh';
import {
  DAY,
  FULL_ZIP,
  fullList,
  memoryStore,
  NOW,
  serving,
  STAMP,
} from '@/features/screening/test/refresh-helpers';
import { LISTED_SOLANA } from '@/features/screening/test/sdn-fixture';
import {
  refreshAlert,
  refreshJobOutcome,
  sanctionsRefreshJob,
  type MemoryAnswer,
  type SanctionsRefreshDeps,
} from '../server/sanctions-refresh-job';

const POOL = { fake: true } as unknown as Db;

type Note = NonNullable<SanctionsRefreshDeps['note']>;

function setup(overrides: Partial<SanctionsRefreshDeps> & { stored?: unknown } = {}) {
  const store = memoryStore(overrides.stored ?? null);
  const note = vi.fn<Note>(() => Promise.resolve('clear'));
  const deps: SanctionsRefreshDeps = {
    access: () => ({ ok: true, db: POOL }),
    now: () => NOW,
    fetch: serving(FULL_ZIP),
    store: () => store,
    note,
    ...overrides,
  };
  return { job: sanctionsRefreshJob(deps), store, note };
}

describe('the sanctions refresh job', () => {
  it('says what is missing when the database is not set up, and fetches nothing', async () => {
    const fetchImpl = serving(FULL_ZIP);
    const { job } = setup({
      access: () => ({ ok: false, reason: 'url_missing' }),
      fetch: fetchImpl,
    });
    expect(await job.run({})).toEqual({ kind: 'not_configured', reason: 'url_missing' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('stores a clean list, clears the warnings memory, and raises nothing', async () => {
    const { job, store, note } = setup();
    const outcome = await job.run({});
    expect(outcome).toMatchObject({
      kind: 'done',
      summary: {
        status: 'updated',
        publishedOn: '2026-12-02',
        solanaAddresses: 4,
        keysRemoved: 0,
        warnings: '',
        memory: 'clear',
      },
    });
    expect(store.current()).toEqual(fullList(NOW));
    expect(note).toHaveBeenCalledWith(POOL, []);
  });

  it('is safe to run twice in a row: the second run confirms the same list', async () => {
    const { job, store } = setup({ stored: fullList(NOW - DAY) });
    expect(await job.run({})).toMatchObject({ kind: 'done', summary: { status: 'unchanged' } });
    expect(await job.run({})).toMatchObject({ kind: 'done', summary: { status: 'unchanged' } });
    expect(store.current()).toEqual(fullList(NOW));
  });

  it('raises every run that kept the last good list, without touching the memory', async () => {
    const { job, note } = setup({ stored: fullList(NOW - DAY), fetch: serving(FULL_ZIP, 503) });
    for (let run = 0; run < 2; run += 1) {
      const outcome = await job.run({});
      expect(outcome).toMatchObject({
        kind: 'alert',
        reasons: ['kept_last_good', 'download_status'],
        summary: { status: 'kept_last_good', problem: 'download_status' },
      });
    }
    expect(note).not.toHaveBeenCalled();
  });

  it('raises a new warning once, then stays quiet while the memory says repeat', async () => {
    const delisted = '11111111111111111111111111111111';
    const stored = { ...fullList(NOW - DAY), solanaAddresses: [...LISTED_SOLANA, delisted].sort() };
    const answers: WarningsMemory[] = ['new', 'repeat'];
    const note = vi.fn<Note>(() => Promise.resolve(answers.shift() ?? 'repeat'));
    const { job } = setup({ stored, note });
    const first = await job.run({});
    expect(first).toMatchObject({
      kind: 'alert',
      reasons: ['warnings', 'keys_removed', 'new'],
      summary: { keysRemoved: 1, warnings: 'keys_removed', memory: 'new' },
    });
    expect(note).toHaveBeenCalledWith(POOL, ['keys_removed']);
    expect(JSON.stringify(first)).not.toContain(delisted);
  });

  it('raises the warnings when their memory cannot be reached, naming why in the log', async () => {
    const delisted = '11111111111111111111111111111111';
    const stored = { ...fullList(NOW - DAY), solanaAddresses: [...LISTED_SOLANA, delisted].sort() };
    const note = vi.fn<Note>(() => Promise.reject(new TypeError('socket hang up')));
    const outcome = await setup({ stored, note }).job.run({});
    expect(outcome).toMatchObject({
      kind: 'alert',
      log: { memory: 'unavailable', memoryFailure: 'TypeError' },
    });
  });
});

function stored(warnings: RefreshWarning[]): RefreshOutcome {
  const list = fullList(NOW);
  return { status: 'unchanged', list, listedMints: [], keysRemoved: 0, warnings, download: STAMP };
}

describe('refreshAlert', () => {
  const kept: RefreshOutcome = {
    status: 'kept_last_good',
    problem: 'download_timeout',
    lastGood: fullList(NOW - DAY),
    download: null,
  };

  it('always raises a kept list: the 72 hours are running out', () => {
    for (const memory of ['not_noted', 'repeat'] as MemoryAnswer[]) {
      expect(refreshAlert(kept, memory)).toBe(true);
    }
  });

  it('never raises a list without warnings', () => {
    expect(refreshAlert(stored([]), 'clear')).toBe(false);
    expect(refreshAlert(stored([]), 'unavailable')).toBe(false);
  });

  it('raises warnings unless the same ones were raised less than a week ago', () => {
    const warned = stored(['keys_differ']);
    const raised = (['new', 'reminder', 'no_list', 'unavailable'] as MemoryAnswer[]).map((memory) =>
      refreshAlert(warned, memory),
    );
    expect(raised).toEqual([true, true, true, true]);
    expect(refreshAlert(warned, 'repeat')).toBe(false);
  });
});

describe('refreshJobOutcome', () => {
  it('answers with counts and fixed words, and logs the file stamp only in the log', () => {
    const outcome = refreshJobOutcome(stored(['listed_mint', 'keys_differ']), 'reminder');
    expect(outcome).toMatchObject({
      kind: 'alert',
      reasons: ['warnings', 'keys_differ,listed_mint', 'reminder'],
      log: { downloadEtag: STAMP.etag, memory: 'reminder' },
    });
    if (outcome.kind !== 'alert') throw new Error('expected an alert');
    expect(JSON.stringify(outcome.summary)).not.toContain(STAMP.etag);
    for (const address of LISTED_SOLANA) expect(JSON.stringify(outcome)).not.toContain(address);
  });
});
