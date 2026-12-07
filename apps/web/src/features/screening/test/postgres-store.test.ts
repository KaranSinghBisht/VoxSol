import type { Queryable } from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import { loadSanctionsList } from '../sanctions-list';
import { noteRefreshWarnings, postgresSanctionsStore } from '../server/postgres-store';
import { fullList, NOW } from './refresh-helpers';

/**
 * A stand-in for postgres.js's tagged template: @voxsol/db exports no test
 * database, so these check what the adapter sends and how it reads the
 * answer. The SQL itself is tested against Postgres in packages/db.
 */
function fakeDb(rows: unknown[] | Error) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const sql = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ sql: strings.join('$'), values });
    return rows instanceof Error ? Promise.reject(rows) : Promise.resolve(rows);
  });
  return { db: sql as unknown as Queryable, calls };
}

describe('postgresSanctionsStore', () => {
  it('reads an empty table as no list, which screening answers "cannot say"', async () => {
    const { db } = fakeDb([]);
    const store = postgresSanctionsStore(db);
    expect(await store.read()).toBeNull();
    expect(await loadSanctionsList(store)).toEqual({ ok: false, reason: 'no_list' });
  });

  it('reads an unreachable database as "list_unavailable"', async () => {
    const { db } = fakeDb(new Error('connection refused'));
    expect(await loadSanctionsList(postgresSanctionsStore(db))).toEqual({
      ok: false,
      reason: 'list_unavailable',
    });
  });

  it('writes the whole list into the one sanctions_list row', async () => {
    const { db, calls } = fakeDb([]);
    await postgresSanctionsStore(db).write(fullList(NOW));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql).toContain('insert into voxsol.sanctions_list');
    expect(calls[0]?.values).toEqual(
      expect.arrayContaining(['2026-12-02', 19_630, fullList(NOW).solanaAddresses]),
    );
  });
});

describe('noteRefreshWarnings', () => {
  it('sends the warnings sorted and without repeats, and reads the answer', async () => {
    const { db, calls } = fakeDb([{ memory: 'new' }]);
    expect(await noteRefreshWarnings(db, ['listed_mint', 'keys_differ', 'listed_mint'])).toBe(
      'new',
    );
    expect(calls[0]?.sql).toContain('voxsol.note_sanctions_warnings(');
    expect(calls[0]?.values).toEqual(['keys_differ,listed_mint']);
  });

  it('sends an empty string for a clean run', async () => {
    const { db, calls } = fakeDb([{ memory: 'clear' }]);
    expect(await noteRefreshWarnings(db, [])).toBe('clear');
    expect(calls[0]?.values).toEqual(['']);
  });

  it('throws on an answer it does not know, so the caller raises the alert', async () => {
    const { db } = fakeDb([{ memory: 'maybe' }]);
    await expect(noteRefreshWarnings(db, ['keys_differ'])).rejects.toThrow();
  });
});
