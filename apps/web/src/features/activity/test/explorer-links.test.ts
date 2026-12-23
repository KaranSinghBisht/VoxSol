import { describe, expect, it } from 'vitest';
import { EXPLORER_TX_URL } from '../activity-format';
import { activityRows } from '../activity-view';
import type { ActivityEntry } from '../contract';
import { counterpartyLabel, type KnownContact } from '../counterparty';
import { addressOf, middleChanged, receive, send, signatureOf } from './entries';

const MOM = { name: 'Mom', address: addressOf(7) };
const BOOK = [MOM];
const POISON = middleChanged(MOM.address);
const STRANGER = addressOf(8);

const linkOf = (entry: ActivityEntry) => `${EXPLORER_TX_URL}${entry.signature}`;

/** Every row, from both lists, with where it was put. */
function rowsOf(entries: readonly ActivityEntry[], book: readonly KnownContact[] | null = BOOK) {
  const { shown, hidden } = activityRows(entries, book);
  return [
    ...shown.map((row) => ({ ...row, list: 'shown' as const })),
    ...hidden.map((row) => ({ ...row, list: 'hidden' as const })),
  ];
}

describe('the explorer link, which shows every address in full', () => {
  it('is never offered for a receive from outside the book, in the main list or the hidden one', () => {
    const entries = [
      receive('USDC', 5_000_000n, POISON),
      receive('USDC', 1n, POISON),
      receive('SOL', 2_000_000n, STRANGER),
      receive('SOL', 0n, null),
      receive('USDT', 1_000_000n, null),
    ];
    const rows = rowsOf(entries);
    expect(rows.map((row) => row.list).sort()).toEqual([
      'hidden',
      'hidden',
      'shown',
      'shown',
      'shown',
    ]);
    for (const row of rows) expect(row.link).toBeNull();
  });

  it('is never offered for a receive when no verified book is at hand', () => {
    for (const row of rowsOf([receive('USDC', 9_000_000n, MOM.address)], null)) {
      expect(row.link).toBeNull();
    }
  });

  it('is offered for a receive from a contact the verified book names, shown or small', () => {
    const big = receive('USDC', 5_000_000n, MOM.address);
    const small = receive('USDC', 1n, MOM.address);
    const rows = rowsOf([big, small]);
    expect(rows.map((row) => [row.list, row.link])).toEqual([
      ['shown', linkOf(big)],
      ['shown', linkOf(small)],
    ]);
  });

  it('is offered for the user’s own transactions: sends, swaps, moves between wallets, what the AI spent, and what left outside VoxSol', () => {
    const own = [
      send(),
      send({ kind: 'swap', signature: signatureOf(252), counterparty: null }),
      send({ kind: 'between_wallets', signature: signatureOf(253), counterparty: null }),
      send({ kind: 'allowance_send', signature: signatureOf(249), counterparty: STRANGER }),
      send({ kind: 'allowance_swap', signature: signatureOf(248), counterparty: null }),
      send({
        kind: 'outside',
        source: 'chain',
        signature: signatureOf(254),
        counterparty: STRANGER,
      }),
    ];
    for (const row of rowsOf(own)) {
      expect(row.list).toBe('shown');
      expect(row.link).toBe(linkOf(row.entry));
    }
  });
});

describe('the look-alike flag', () => {
  const flagged = (address: string) => {
    const label = counterpartyLabel(address, BOOK);
    return label.kind === 'unknown' ? label.lookalikeOf : 'not unknown';
  };
  const mom = MOM.address;
  const flipCase = (char: string) =>
    char === char.toLowerCase() ? char.toUpperCase() : char.toLowerCase();

  it('catches the first or the last three characters, case aside', () => {
    const stranger = addressOf(9);
    expect(flagged(`${mom.slice(0, 3)}${stranger.slice(3)}`)).toBe('Mom');
    expect(flagged(`${stranger.slice(0, -3)}${mom.slice(-3)}`)).toBe('Mom');
    const caseFlipped = `${flipCase(mom.charAt(0))}${mom.slice(1, 4)}${stranger.slice(4)}`;
    expect(caseFlipped.slice(0, 3)).not.toBe(mom.slice(0, 3));
    expect(flagged(caseFlipped)).toBe('Mom');
  });

  it('leaves an address that shares neither end alone', () => {
    const other = addressOf(9);
    expect(other.slice(0, 3).toLowerCase()).not.toBe(mom.slice(0, 3).toLowerCase());
    expect(other.slice(-3).toLowerCase()).not.toBe(mom.slice(-3).toLowerCase());
    expect(flagged(other)).toBeNull();
  });
});
