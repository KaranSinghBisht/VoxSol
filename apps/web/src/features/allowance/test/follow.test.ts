import { getAddressDecoder, getBase64Decoder } from '@solana/kit';
import type { SignatureSeen } from '@/features/chain/browser-chain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askAfterMoves } from '@/features/portfolio/money-moved';
import { JOURNAL_STORE } from '../database';
import { followAllowance } from '../gate/follow';
import { allowanceJournal, sentOf, type JournalEntry } from '../gate/journal';
import { resendAllowance } from '../gate/submit';
import { finalHold } from '../spend/offer-send';
import type { AllowanceChain } from '../gate/types';
import { memoryDatabase } from './memory';

const CONFIG = getAddressDecoder().decode(new Uint8Array(32).fill(4));
const HEIGHT = 100n;

function entry(
  signature = 'signature',
  operation: JournalEntry['operation'] = 'stop',
): JournalEntry {
  return {
    userId: 'user',
    operation,
    config: CONFIG,
    signature,
    signedWire: new Uint8Array([9, 8, 7]),
    lastValidBlockHeight: HEIGHT,
    committedAtMs: 1,
  };
}

function seen(kind: 'not_found' | 'pending' | 'final'): SignatureSeen {
  if (kind === 'final') return { state: 'finalized', failed: false };
  if (kind === 'pending') return { state: 'pending' };
  return { state: 'not_found' };
}

function chain(input: {
  readonly kind: 'not_found' | 'pending' | 'final';
  readonly height: bigint;
  readonly statusSource: string;
  readonly pointSource: string;
  readonly window: bigint;
  readonly onSend?: (encoded: string) => void;
}): Pick<
  AllowanceChain,
  'getSignatureStatus' | 'getFinalizedPoint' | 'historyWindow' | 'sendTransaction'
> {
  return {
    getSignatureStatus: () =>
      Promise.resolve({
        ok: true,
        value: { value: seen(input.kind), contextSlot: 10n, source: input.statusSource },
      }),
    getFinalizedPoint: () =>
      Promise.resolve({
        ok: true,
        value: { value: { height: input.height }, contextSlot: 10n, source: input.pointSource },
      }),
    historyWindow: (source) => (source === input.statusSource ? input.window : null),
    sendTransaction: (encoded) => {
      input.onSend?.(encoded);
      return Promise.resolve({ ok: true, value: 'node-word' });
    },
  };
}

async function stored(row: JournalEntry = entry()) {
  const db = memoryDatabase();
  const journal = allowanceJournal(() => db.factory);
  await journal.put(row);
  const read = await journal.get('user');
  if (read.status !== 'ok') throw new Error(read.status);
  const found = read.entries[0];
  if (found === undefined) throw new Error('missing entry');
  return { db, journal, sent: sentOf(found) };
}

describe('following an allowance signature', () => {
  it('answers from the signed bytes alone, and keeps the entry when the verdict is not settled', async () => {
    const different = await stored();
    const undecided = await followAllowance(
      chain({
        kind: 'not_found',
        height: different.sent.lifeBound + 1n,
        statusSource: 'b',
        pointSource: 'a',
        window: 10_000n,
      }),
      different.sent,
    );
    expect(undecided).toMatchObject({ verdict: 'undecided', pollAfterMs: 2_000 });
    expect((await different.journal.get('user')).status).toBe('ok');

    const expired = await stored();
    const still = await followAllowance(
      chain({
        kind: 'pending',
        height: expired.sent.lifeBound + 1_000n,
        statusSource: 'a',
        pointSource: 'a',
        window: 10_000n,
      }),
      expired.sent,
      expired.journal,
    );
    expect(still).toMatchObject({ verdict: 'undecided' });
    expect((await expired.journal.get('user')).status).toBe('ok');
  });

  it('removes a settled signature and still reports the verdict when the delete throws', async () => {
    const gone = await stored();
    const never = await followAllowance(
      chain({
        kind: 'not_found',
        height: gone.sent.lifeBound + 1n,
        statusSource: 'a',
        pointSource: 'a',
        window: 10_000n,
      }),
      gone.sent,
      gone.journal,
    );
    expect(never).toMatchObject({ verdict: 'never', pollAfterMs: null, submitTimeoutMs: 15_000 });
    expect((await gone.journal.get('user')).status).toBe('empty');

    const old = await stored();
    const unconfirmable = await followAllowance(
      chain({
        kind: 'not_found',
        height: old.sent.lifeBound + 10_000n + 1n,
        statusSource: 'a',
        pointSource: 'a',
        window: 10_000n,
      }),
      old.sent,
      old.journal,
    );
    expect(unconfirmable).toMatchObject({ verdict: 'unconfirmable', pollAfterMs: null });
    expect((await old.journal.get('user')).status).toBe('empty');

    const stuck = await stored();
    const reported = await followAllowance(
      chain({
        kind: 'final',
        height: stuck.sent.lifeBound + 1n,
        statusSource: 'a',
        pointSource: 'a',
        window: 10_000n,
      }),
      stuck.sent,
      { remove: () => Promise.reject(new Error('journal delete failed')) },
    );
    expect(reported.verdict).toBe('final');
    expect((await stuck.journal.get('user')).status).toBe('ok');
  });

  it('keeps a damaged row until a settled follow removes it', async () => {
    const db = memoryDatabase();
    const journal = allowanceJournal(() => db.factory);
    const row = entry('damaged', 'pay');
    await journal.put(row);
    const stored = db.row(JOURNAL_STORE, 'damaged');
    if (stored === undefined) throw new Error('missing row');
    stored.hash = 'ab'.repeat(32);
    const read = await journal.get('user');
    expect(read.status).toBe('corrupt');
    expect(db.row(JOURNAL_STORE, 'damaged')).toBeDefined();
    const followed = await followAllowance(
      chain({
        kind: 'final',
        height: 0n,
        statusSource: 'a',
        pointSource: 'a',
        window: 10_000n,
      }),
      sentOf(row),
      journal,
    );
    expect(followed.verdict).toBe('final');
    expect(db.row(JOURNAL_STORE, 'damaged')).toBeUndefined();
  });

  it('still reports the verdict when the delete never answers', async () => {
    const { sent } = await stored();
    const followed = await followAllowance(
      chain({
        kind: 'final',
        height: 0n,
        statusSource: 'a',
        pointSource: 'a',
        window: 10_000n,
      }),
      sent,
      { remove: () => new Promise(() => undefined) },
      () => Promise.resolve(),
    );
    expect(followed).toMatchObject({ verdict: 'final', pollAfterMs: null });
  });

  it('leaves the other entry when one signature for the same user is settled', async () => {
    const db = memoryDatabase();
    const journal = allowanceJournal(() => db.factory);
    await journal.put(entry('pay-sig', 'pay'));
    await journal.put(entry('stop-sig', 'stop'));
    const read = await journal.get('user');
    if (read.status !== 'ok') throw new Error(read.status);
    const stop = read.entries.find((row) => row.signature === 'stop-sig');
    if (stop === undefined) throw new Error('missing stop');
    const followed = await followAllowance(
      chain({
        kind: 'final',
        height: sentOf(stop).lifeBound + 1n,
        statusSource: 'a',
        pointSource: 'a',
        window: 10_000n,
      }),
      sentOf(stop),
      journal,
    );
    expect(followed.verdict).toBe('final');
    const left = await journal.get('user');
    expect(left.status).toBe('ok');
    if (left.status !== 'ok') return;
    expect(left.entries.map((row) => row.signature)).toEqual(['pay-sig']);
  });

  it('keeps a final pay when the mark is not proven, and still drops a stop', async () => {
    const db = memoryDatabase();
    const journal = allowanceJournal(() => db.factory);
    await journal.put(entry('pay-open', 'pay'));
    const read = await journal.get('user');
    if (read.status !== 'ok') throw new Error(read.status);
    const pay = read.entries[0];
    if (pay === undefined) throw new Error('missing pay');
    const looked = chain({
      kind: 'final',
      height: 0n,
      statusSource: 'a',
      pointSource: 'a',
      window: 10_000n,
    });
    const kept = await followAllowance(looked, sentOf(pay), journal, undefined, () =>
      Promise.resolve('keep'),
    );
    expect(kept.verdict).toBe('final');
    expect((await journal.get('user')).status).toBe('ok');
    await followAllowance(looked, sentOf(pay), journal, undefined, () => Promise.resolve('drop'));
    expect(db.row(JOURNAL_STORE, 'pay-open')).toBeUndefined();
    await journal.put(entry('stop-open', 'stop'));
    const stop = sentOf(entry('stop-open', 'stop'));
    await followAllowance(looked, stop, journal, undefined, () => Promise.resolve('keep'));
    expect(db.row(JOURNAL_STORE, 'stop-open')).toBeUndefined();
  });

  it('drops a final pay when the mark is refused, which is what Home and the screen do', async () => {
    const db = memoryDatabase();
    const journal = allowanceJournal(() => db.factory);
    await journal.put(entry('pay-open', 'pay'));
    const read = await journal.get('user');
    if (read.status !== 'ok') throw new Error(read.status);
    const pay = read.entries[0];
    if (pay === undefined) throw new Error('missing pay');
    const looked = chain({
      kind: 'final',
      height: 0n,
      statusSource: 'a',
      pointSource: 'a',
      window: 10_000n,
    });
    const dropped = await followAllowance(looked, sentOf(pay), journal, undefined, () =>
      finalHold(() => Promise.resolve(null), pay.signature, new AbortController().signal),
    );
    expect(dropped.verdict).toBe('final');
    expect((await journal.get('user')).status).toBe('empty');
  });

  it('resends the stored bytes and does not send once the signature has settled', async () => {
    const open = await stored();
    let sent = '';
    const resent = await resendAllowance(
      chain({
        kind: 'not_found',
        height: 0n,
        statusSource: 'a',
        pointSource: 'a',
        window: 10_000n,
        onSend: (encoded) => {
          sent = encoded;
        },
      }),
      open.sent,
    );
    expect(resent).toEqual({ ok: true, sent: open.sent, accepted: true });
    if (!resent.ok) return;
    expect(resent.sent.signature).toBe('signature');
    expect(sent).toBe(getBase64Decoder().decode(open.sent.signedWire));

    const done = await stored();
    let calls = 0;
    const settled = await resendAllowance(
      chain({
        kind: 'final',
        height: done.sent.lifeBound + 1n,
        statusSource: 'a',
        pointSource: 'a',
        window: 10_000n,
        onSend: () => {
          calls += 1;
        },
      }),
      done.sent,
    );
    expect(settled).toEqual({ ok: false, code: 'settled', verdict: 'final' });
    expect(calls).toBe(0);
  });
});

describe('the balances card hears of a move', () => {
  beforeEach(() => {
    // The clock too: a card that opens within seconds of a move asks once more for that one.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** How often the balances are asked for once `kind` has been seen on the chain. */
  async function asksAfter(kind: 'not_found' | 'pending' | 'final', height = 0n): Promise<number> {
    const ask = vi.fn();
    const stop = askAfterMoves(ask);
    const seenChain = chain({ kind, height, statusSource: 'a', pointSource: 'a', window: 10_000n });
    await followAllowance(seenChain, sentOf(entry()));
    vi.advanceTimersByTime(60_000);
    stop();
    return ask.mock.calls.length;
  }

  it('only when it is final: not while it is pending, and not when it never happened', async () => {
    expect(await asksAfter('final')).toBe(2);
    expect(await asksAfter('pending')).toBe(0);
    expect(await asksAfter('not_found')).toBe(0);
    expect(await asksAfter('not_found', HEIGHT + 1_000n)).toBe(0);
  });
});
