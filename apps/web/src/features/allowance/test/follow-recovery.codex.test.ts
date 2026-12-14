import { getAddressDecoder } from '@solana/kit';
import { expect, it, vi } from 'vitest';
import type { SignatureSeen } from '@/features/chain/browser-chain';
import { LIFE_LAG_BLOCKS } from '@/features/send/send-state';
import { followAllowance } from '../gate/follow';
import { allowanceJournal, journalAllows, sentOf, type JournalEntry } from '../gate/journal';
import { finalHold } from '../spend/offer-send';
import { memoryDatabase } from './memory';

const entry: JournalEntry = {
  userId: 'local',
  operation: 'pay',
  config: getAddressDecoder().decode(new Uint8Array(32).fill(12)),
  signature: 'first',
  signedWire: new Uint8Array([1, 2, 3]),
  lastValidBlockHeight: 210n,
  committedAtMs: 10,
};
const bound = entry.lastValidBlockHeight + LIFE_LAG_BLOCKS;
const history = 30n;

function poll(
  height: bigint,
  value: SignatureSeen = { state: 'not_found' },
  contextSlot = 800n,
  source = 'a',
): Parameters<typeof followAllowance>[0] {
  return {
    getFinalizedPoint: () =>
      Promise.resolve({
        ok: true,
        value: { source: 'a', contextSlot: 800n, value: { height } },
      }),
    getSignatureStatus: () => Promise.resolve({ ok: true, value: { source, contextSlot, value } }),
    historyWindow: () => history,
  };
}

async function reopen() {
  const db = memoryDatabase();
  const open = () => allowanceJournal(() => db.factory);
  await open().put(entry);
  const journal = open();
  const lookup = await journal.get(entry.userId);
  if (lookup.status !== 'ok' || !lookup.entries[0]) throw new Error('Entry missing on reopen');
  const sent = sentOf(lookup.entries[0]);
  expect(sent.lifeBound).toBe(bound);
  expect(sent.signedWire).toEqual(entry.signedWire);
  return { sent, journal, open };
}

it('holds a recovered payment through inconclusive reads until the delayed final answer', async () => {
  const { sent, journal, open } = await reopen();
  const mark = vi.fn(() => Promise.resolve('marked'));
  const hold = () => finalHold(mark, sent.signature, new AbortController().signal);
  for (const chain of [
    poll(bound),
    poll(bound + 1n, { state: 'not_found' }, 799n),
    poll(bound + 1n, { state: 'not_found' }, 800n, 'b'),
    poll(bound + 1n, { state: 'pending' }),
  ]) {
    const result = await followAllowance(chain, sent, journal, undefined, hold);
    expect(result.verdict).toBe('undecided');
    expect(result.pollAfterMs).toBeGreaterThan(0);
    expect(await journalAllows(open(), entry.userId, 'pay')).toEqual({
      ok: false,
      code: 'unresolved_journal',
    });
    expect(mark).not.toHaveBeenCalled();
  }
  const final = poll(bound + 2n, { state: 'finalized', failed: false });
  expect(await followAllowance(final, sent, journal, undefined, hold)).toMatchObject({
    verdict: 'final',
    pollAfterMs: null,
  });
  expect(mark).toHaveBeenCalledExactlyOnceWith(entry.signature, expect.any(AbortSignal));
  expect(await open().get(entry.userId)).toEqual({ status: 'empty' });
});

it.each([
  { height: bound + history, verdict: 'never' },
  { height: bound + history + 1n, verdict: 'unconfirmable' },
])(
  'returns $verdict at finalized height $height without a paid mark',
  async ({ height, verdict }) => {
    const { sent, journal, open } = await reopen();
    const hold = vi.fn(() => Promise.resolve('drop' as const));
    expect(await followAllowance(poll(height), sent, journal, undefined, hold)).toMatchObject({
      verdict,
      pollAfterMs: null,
    });
    expect(hold).not.toHaveBeenCalled();
    expect(await open().get(entry.userId)).toEqual({ status: 'empty' });
  },
);
