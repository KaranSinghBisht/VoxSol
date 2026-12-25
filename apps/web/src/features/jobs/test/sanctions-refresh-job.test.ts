import type { Db } from '@voxsol/db';
import { describe, expect, it } from 'vitest';
import type { ListWriteResult, WarningsMemory } from '@/features/screening/sanctions-list';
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
import { handleJobRequest } from '../server/job-handler';
import {
  refreshAlert,
  refreshJobOutcome,
  sanctionsRefreshJob,
  type SanctionsRefreshDeps,
} from '../server/sanctions-refresh-job';
import { AUTHORIZED, deps, fakeJob, jobRequest } from './job-helpers';

const POOL = { fake: true } as unknown as Db;
const DELISTED = '11111111111111111111111111111111';

function setup(stored: unknown = null, answer?: ListWriteResult, fetchStatus = 200) {
  const store = memoryStore(stored, answer);
  const deps: SanctionsRefreshDeps = {
    access: () => ({ ok: true, db: POOL }),
    now: () => NOW,
    fetch: serving(FULL_ZIP, fetchStatus),
    store: () => store,
  };
  return { job: sanctionsRefreshJob(deps), store };
}

describe('the sanctions refresh job', () => {
  it('says what is missing when the database is not set up, and fetches nothing', async () => {
    const fetchImpl = serving(FULL_ZIP);
    const job = sanctionsRefreshJob({
      access: () => ({ ok: false, reason: 'url_missing' }),
      now: () => NOW,
      fetch: fetchImpl,
    });
    expect(await job.run({})).toEqual({ kind: 'not_configured', reason: 'url_missing' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('stores a clean list and raises nothing', async () => {
    const { job, store } = setup();
    expect(await job.run({})).toMatchObject({
      kind: 'done',
      summary: { status: 'updated', solanaAddresses: 4, warnings: '', memory: 'clear' },
    });
    expect(store.current()).toEqual(fullList(NOW));
  });

  it('is safe to run twice in a row: the second run confirms the same list', async () => {
    const { job, store } = setup(fullList(NOW - DAY));
    expect(await job.run({})).toMatchObject({ kind: 'done', summary: { status: 'unchanged' } });
    expect(await job.run({})).toMatchObject({ kind: 'done', summary: { status: 'unchanged' } });
    expect(store.current()).toEqual(fullList(NOW));
  });

  it('raises every run that kept the last good list', async () => {
    const { job } = setup(fullList(NOW - DAY), undefined, 503);
    for (let run = 0; run < 2; run += 1) {
      expect(await job.run({})).toMatchObject({
        kind: 'alert',
        reasons: ['kept_last_good', 'download_status'],
        summary: { status: 'kept_last_good', problem: 'download_status' },
      });
    }
  });

  it('raises keys_removed on a new list even when the store calls it a repeat', async () => {
    const stored = { ...fullList(NOW - DAY), solanaAddresses: [...LISTED_SOLANA, DELISTED].sort() };
    const { job } = setup(stored, { written: true, memory: 'repeat' });
    const outcome = await job.run({});
    expect(outcome).toMatchObject({
      kind: 'alert',
      reasons: ['updated', 'warnings', 'keys_removed', 'repeat'],
      summary: { keysRemoved: 1, warnings: 'keys_removed' },
    });
    expect(JSON.stringify(outcome)).not.toContain(DELISTED);
  });

  it('answers done when another refresh stored a newer list meanwhile', async () => {
    const { job } = setup(fullList(NOW - DAY), { written: false });
    expect(await job.run({})).toMatchObject({
      kind: 'done',
      summary: { status: 'superseded', publishedOn: '2026-12-02' },
    });
  });
});

function stored(
  status: 'updated' | 'unchanged',
  warnings: RefreshWarning[],
  memory: WarningsMemory,
): RefreshOutcome {
  const list = fullList(NOW);
  return { status, list, listedMints: [], keysRemoved: 0, warnings, memory, download: STAMP };
}

describe('refreshAlert', () => {
  it('always raises a kept list: the 72 hours are running out', () => {
    const kept: RefreshOutcome = {
      status: 'kept_last_good',
      problem: 'download_timeout',
      lastGood: fullList(NOW - DAY),
      download: null,
    };
    expect(refreshAlert(kept)).toBe(true);
  });

  it('never raises a list without warnings, or a superseded one', () => {
    expect(refreshAlert(stored('updated', [], 'clear'))).toBe(false);
    expect(refreshAlert(stored('unchanged', [], 'clear'))).toBe(false);
    const superseded: RefreshOutcome = {
      status: 'superseded',
      list: fullList(NOW),
      download: STAMP,
    };
    expect(refreshAlert(superseded)).toBe(false);
  });

  it('always raises warnings on a new list, whatever the memory says', () => {
    for (const memory of ['new', 'repeat', 'reminder'] as WarningsMemory[]) {
      expect(refreshAlert(stored('updated', ['listed_mint'], memory))).toBe(true);
    }
  });

  it('deduplicates an unchanged list only while the same warnings were raised within the week', () => {
    const raised = (['new', 'reminder', 'no_list'] as WarningsMemory[]).map((memory) =>
      refreshAlert(stored('unchanged', ['keys_differ'], memory)),
    );
    expect(raised).toEqual([true, true, true]);
    expect(refreshAlert(stored('unchanged', ['keys_differ'], 'repeat'))).toBe(false);
  });
});

describe('refreshJobOutcome', () => {
  it('logs no alert for warnings already raised this week, and one when they are due again', async () => {
    const lineFor = async (memory: WarningsMemory) => {
      const outcome = refreshJobOutcome(stored('unchanged', ['keys_differ'], memory));
      const d = deps();
      await handleJobRequest(jobRequest(AUTHORIZED), fakeJob(outcome).job, d);
      return [...d.log.info.mock.calls, ...d.log.error.mock.calls].map(([, fields]) => fields);
    };
    expect(await lineFor('repeat')).toMatchObject([{ memory: 'repeat', alert: false }]);
    expect(await lineFor('reminder')).toMatchObject([{ memory: 'reminder', alert: true }]);
  });

  it('answers with counts and fixed words, and keeps the file stamp to the log', () => {
    const outcome = refreshJobOutcome(
      stored('unchanged', ['listed_mint', 'keys_differ'], 'reminder'),
    );
    expect(outcome).toMatchObject({
      kind: 'alert',
      reasons: ['unchanged', 'warnings', 'keys_differ,listed_mint', 'reminder'],
      log: { downloadEtag: STAMP.etag, memory: 'reminder' },
    });
    if (outcome.kind !== 'alert') throw new Error('expected an alert');
    expect(JSON.stringify(outcome.summary)).not.toContain(STAMP.etag);
    for (const address of LISTED_SOLANA) expect(JSON.stringify(outcome)).not.toContain(address);
  });
});
