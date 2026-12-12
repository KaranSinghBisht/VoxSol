import { getAddressDecoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { LIFE_LAG_BLOCKS } from '@/features/send/send-state';
import { broadcastAfterJournal } from '../gate/broadcast';
import { allowanceJournal, journalAllows, type Journal, type JournalEntry } from '../gate/journal';
import {
  ALLOWANCE_DB_NAME,
  ALLOWANCE_DB_VERSION,
  DEVICE_STORE,
  JOURNAL_STORE,
  PRESET_STORE,
} from '../database';
import { openDeviceKeyStore } from '../device/store';
import type { SentAllowance } from '../gate/types';
import { memoryDatabase } from './memory';

const CONFIG = getAddressDecoder().decode(new Uint8Array(32).fill(9));
const HANG = (): Promise<void> => new Promise(() => undefined);

/** What sends once the journal is written, with nothing to take back unless a test says so. */
const broadcast = (
  input: Omit<Parameters<typeof broadcastAfterJournal>[0], 'undo'> & {
    readonly undo?: () => Promise<unknown>;
  },
) => broadcastAfterJournal({ undo: () => Promise.resolve(), ...input });

function entry(
  signature = 'signature',
  operation: JournalEntry['operation'] = 'stop',
): JournalEntry {
  return {
    userId: 'user',
    operation,
    config: CONFIG,
    signature,
    signedWire: new Uint8Array([1, 2, 3, 4]),
    lastValidBlockHeight: 100n,
    committedAtMs: 5,
  };
}

function sentFor(row: JournalEntry): SentAllowance {
  return {
    signature: row.signature,
    operation: row.operation,
    config: row.config,
    signedWire: row.signedWire,
    lifeBound: row.lastValidBlockHeight + LIFE_LAG_BLOCKS,
  };
}

describe('the allowance journal', () => {
  it('resolves a strict write only when the transaction completes', async () => {
    const db = memoryDatabase();
    db.hold = true;
    const journal = allowanceJournal(() => db.factory);
    const seen = db.whenTransaction();
    let done = false;
    const pending = journal.put(entry()).then(() => {
      done = true;
    });
    await seen;
    expect(db.durability).toBe('strict');
    expect(done).toBe(false);
    db.release();
    await pending;
    expect(done).toBe(true);
    db.hold = false;
    const read = await journal.get('user');
    expect(read.status).toBe('ok');
    if (read.status !== 'ok') return;
    expect(read.entries).toHaveLength(1);
    expect(read.entries[0]).not.toHaveProperty('hash');
  });

  it('keeps a version 1 device key and adds the other stores', async () => {
    const db = memoryDatabase(1);
    db.seed(DEVICE_STORE, { userId: 'user', keyPair: { publicKey: {}, privateKey: {} } });
    const keys = await openDeviceKeyStore(db.factory);
    expect((await keys.get('user'))?.userId).toBe('user');
    expect(db.created).toEqual([PRESET_STORE, JOURNAL_STORE]);
    expect(db.opened[0]).toEqual({ name: ALLOWANCE_DB_NAME, version: ALLOWANCE_DB_VERSION });
    const journal = allowanceJournal(() => db.factory);
    await journal.put(entry());
    expect((await journal.get('user')).status).toBe('ok');
  });

  it('keeps a payment when a later stop for the same user is removed', async () => {
    const db = memoryDatabase();
    const journal = allowanceJournal(() => db.factory);
    await journal.put(entry('pay-sig', 'pay'));
    await journal.put(entry('stop-sig', 'stop'));
    const both = await journal.get('user');
    expect(both.status).toBe('ok');
    if (both.status !== 'ok') return;
    expect(both.entries.map((row) => row.signature).sort()).toEqual(['pay-sig', 'stop-sig']);
    expect(await journalAllows(journal, 'user', 'pay')).toEqual({
      ok: false,
      code: 'unresolved_journal',
    });
    expect(await journal.remove('stop-sig')).toBe(true);
    const left = await journal.get('user');
    expect(left.status).toBe('ok');
    if (left.status !== 'ok') return;
    expect(left.entries.map((row) => row.signature)).toEqual(['pay-sig']);
    expect(await journalAllows(journal, 'user', 'pay')).toEqual({
      ok: false,
      code: 'unresolved_journal',
    });
  });

  it('reports a damaged row and keeps it, so a later pay stays blocked', async () => {
    const db = memoryDatabase();
    const journal = allowanceJournal(() => db.factory);
    await journal.put(entry('good', 'pay'));
    await journal.put(entry('bad', 'stop'));
    const row = db.row(JOURNAL_STORE, 'bad');
    if (row === undefined) throw new Error('missing row');
    row.hash = 'ab'.repeat(32);
    const read = await journal.get('user');
    expect(read.status).toBe('corrupt');
    if (read.status !== 'corrupt') return;
    expect(read.broken).toEqual(['bad']);
    expect(read.entries.map((item) => item.signature)).toEqual(['good']);
    expect(db.row(JOURNAL_STORE, 'bad')).toBeDefined();
    expect(db.row(JOURNAL_STORE, 'good')).toBeDefined();
    expect(await journalAllows(journal, 'user', 'pay')).toEqual({ ok: false, code: 'corrupt' });

    const alone = memoryDatabase();
    const pays = allowanceJournal(() => alone.factory);
    await pays.put(entry('pay-sig', 'pay'));
    const damaged = alone.row(JOURNAL_STORE, 'pay-sig');
    if (damaged === undefined) throw new Error('missing pay');
    damaged.hash = 'cd'.repeat(32);
    const held = await pays.get('user');
    expect(held.status).toBe('corrupt');
    expect(alone.row(JOURNAL_STORE, 'pay-sig')).toBeDefined();
    expect(await journalAllows(pays, 'user', 'pay')).toEqual({ ok: false, code: 'corrupt' });
  });

  it('keeps an operation this version does not know, and an exit still proceeds', async () => {
    const db = memoryDatabase();
    const journal = allowanceJournal(() => db.factory);
    await journal.put(entry('future-sig', 'pay'));
    const row = db.row(JOURNAL_STORE, 'future-sig');
    if (row === undefined) throw new Error('missing row');
    row.operation = 'stake';
    const read = await journal.get('user');
    expect(read.status).toBe('ok');
    const kept = db.row(JOURNAL_STORE, 'future-sig');
    if (kept === undefined) throw new Error('the row was deleted');
    expect(kept.operation).toBe('stake');
    expect(await journalAllows(journal, 'user', 'stop')).toEqual({ ok: true });
    expect(await journalAllows(journal, 'user', 'move_home')).toEqual({ ok: true });
    expect(await journalAllows(journal, 'user', 'stop_and_home')).toEqual({ ok: true });
    expect(await journalAllows(journal, 'user', 'pay')).toEqual({
      ok: false,
      code: 'unresolved_journal',
    });
  });

  it('deletes only the signature that was named', async () => {
    const db = memoryDatabase();
    const journal = allowanceJournal(() => db.factory);
    await journal.put(entry());
    expect(await journal.remove('wrong')).toBe(false);
    expect((await journal.get('user')).status).toBe('ok');
    expect(await journal.remove('signature')).toBe(true);
    expect((await journal.get('user')).status).toBe('empty');
  });

  it('does not read the journal for an exit', async () => {
    let reads = 0;
    const journal: Journal = {
      get: () => {
        reads += 1;
        return Promise.resolve({ status: 'empty' });
      },
      put: () => Promise.resolve(),
      remove: () => Promise.resolve(false),
    };
    expect(await journalAllows(journal, 'user', 'stop')).toEqual({ ok: true });
    expect(await journalAllows(journal, 'user', 'move_home')).toEqual({ ok: true });
    expect(reads).toBe(0);
    expect(await journalAllows(journal, 'user', 'pay')).toEqual({ ok: true });
    expect(reads).toBe(1);
  });

  it('holds back a later operation when the journal fails or never answers', async () => {
    const failing = (get: Journal['get']): Journal => ({
      get,
      put: () => Promise.resolve(),
      remove: () => Promise.resolve(false),
    });
    const now = () => Promise.resolve();
    for (const get of [
      () => Promise.reject(new Error('down')),
      () => new Promise<never>(() => undefined),
      () => {
        throw new Error('not even a promise');
      },
    ]) {
      expect(await journalAllows(failing(get), 'user', 'pay', now)).toEqual({
        ok: false,
        code: 'journal_failed',
      });
    }
  });

  it('sends an exit whose journal throws, and does not send a later operation', async () => {
    const order: string[] = [];
    const row = entry();
    let release: () => void = () => undefined;
    const pending = broadcast({
      operation: 'stop',
      put: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
      send: () => {
        order.push('send');
        return Promise.resolve({ ok: true, value: 'node-word' });
      },
      sent: sentFor(row),
      delay: HANG,
    });
    await Promise.resolve();
    expect(order).toEqual([]);
    release();
    expect(await pending).toEqual({
      ok: true,
      sent: sentFor(row),
      journaled: true,
      accepted: true,
      rejected: false,
    });
    expect(order).toEqual(['send']);

    let sent = 0;
    const blocked = await broadcast({
      operation: 'pay',
      put: () => Promise.reject(new Error('indexedDB down')),
      send: () => {
        sent += 1;
        return Promise.resolve({ ok: true, value: 'node-word' });
      },
      sent: sentFor(entry('pay-sig', 'pay')),
      delay: HANG,
    });
    expect(blocked).toEqual({ ok: false, code: 'journal_failed' });
    expect(sent).toBe(0);

    const exited = await broadcast({
      operation: 'stop',
      put: () => Promise.reject(new Error('indexedDB down')),
      send: () => {
        sent += 1;
        return Promise.resolve({ ok: false, failure: 'refused' });
      },
      sent: sentFor(row),
      delay: HANG,
    });
    expect(exited).toEqual({
      ok: true,
      sent: sentFor(row),
      journaled: false,
      accepted: false,
      rejected: false,
    });
    expect(sent).toBe(1);
  });

  it('sends an exit when the journal write never settles, and blocks a later operation', async () => {
    let sends = 0;
    const row = entry();
    const exited = await broadcast({
      operation: 'stop',
      put: () => HANG(),
      send: () => {
        sends += 1;
        return Promise.resolve({ ok: true, value: 'node-word' });
      },
      sent: sentFor(row),
      delay: () => Promise.resolve(),
    });
    expect(exited).toEqual({
      ok: true,
      sent: sentFor(row),
      journaled: false,
      accepted: true,
      rejected: false,
    });
    expect(sends).toBe(1);

    sends = 0;
    const blocked = await broadcast({
      operation: 'pay',
      put: () => HANG(),
      send: () => {
        sends += 1;
        return Promise.resolve({ ok: true, value: 'node-word' });
      },
      sent: sentFor(entry('pay-sig', 'pay')),
      delay: () => Promise.resolve(),
    });
    expect(blocked).toEqual({ ok: false, code: 'journal_failed' });
    expect(sends).toBe(0);
  });

  it('takes back a write that finishes after the send was given up', async () => {
    const taken: string[] = [];
    let finish: () => void = () => undefined;
    const blocked = await broadcast({
      operation: 'pay',
      put: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      undo: () => {
        taken.push('undone');
        return Promise.resolve();
      },
      send: () => Promise.resolve({ ok: true, value: 'node-word' }),
      sent: sentFor(entry('pay-sig', 'pay')),
      delay: () => Promise.resolve(),
    });
    expect(blocked).toEqual({ ok: false, code: 'journal_failed' });
    expect(taken).toEqual([]);
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(taken).toEqual(['undone']);
  });

  it('leaves the row of an exit whose write finishes late: that one was sent', async () => {
    const taken: string[] = [];
    let finish: () => void = () => undefined;
    const exited = await broadcast({
      operation: 'stop',
      put: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      undo: () => {
        taken.push('undone');
        return Promise.resolve();
      },
      send: () => Promise.resolve({ ok: true, value: 'node-word' }),
      sent: sentFor(entry()),
      delay: () => Promise.resolve(),
    });
    expect(exited).toMatchObject({ ok: true, journaled: false });
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(taken).toEqual([]);
  });

  it('does not send a setup when the journal cannot be written', async () => {
    let sent = 0;
    const blocked = await broadcast({
      operation: 'setup',
      put: () => Promise.reject(new Error('indexedDB down')),
      send: () => {
        sent += 1;
        return Promise.resolve({ ok: true, value: 'node-word' });
      },
      sent: sentFor(entry('setup-sig', 'setup')),
      delay: HANG,
    });
    expect(blocked).toEqual({ ok: false, code: 'journal_failed' });
    expect(sent).toBe(0);
  });

  it('is made without asking for IndexedDB, which some browsers do not have', async () => {
    const journal = allowanceJournal(() => {
      throw new ReferenceError('indexedDB is not defined');
    });
    await expect(journal.get('user')).rejects.toThrow();
    expect(await journalAllows(journal, 'user', 'pay')).toEqual({
      ok: false,
      code: 'journal_failed',
    });
  });
});
