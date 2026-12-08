import { TOKEN_SYMBOLS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import { activityRows, knownContactsOf } from '../activity-view';
import { counterpartyLabel, maskAddress } from '../counterparty';
import { DUST_THRESHOLDS, isSmallIncoming } from '../dust';
import { addressOf, middleChanged, receive, send } from './entries';

const MOM = { name: 'Mom', address: addressOf(7) };
const STRANGER = addressOf(8);
const BOOK = [MOM];

describe('the dust thresholds', () => {
  it('are about ₹10 of each beta token, in base units', () => {
    expect(DUST_THRESHOLDS).toEqual({ SOL: 1_000_000n, USDC: 100_000n, USDT: 100_000n });
    expect(Object.keys(DUST_THRESHOLDS).sort()).toEqual([...TOKEN_SYMBOLS].sort());
  });

  it.each(TOKEN_SYMBOLS)(
    'hide %s from a stranger just below the threshold, and show it at the threshold',
    (token) => {
      const threshold = DUST_THRESHOLDS[token];
      const below = receive(token, threshold - 1n, STRANGER);
      const at = receive(token, threshold, STRANGER);
      const rows = activityRows([below, at], BOOK);
      expect(rows.hidden.map((row) => row.entry)).toEqual([below]);
      expect(rows.shown.map((row) => row.entry)).toEqual([at]);
    },
  );

  it.each(TOKEN_SYMBOLS)('never hide %s from a contact, however small', (token) => {
    const tiny = receive(token, 1n, MOM.address);
    expect(activityRows([tiny], BOOK).shown.map((row) => row.entry)).toEqual([tiny]);
  });

  it('hides a transfer of nothing, and one with no sender', () => {
    const zero = receive('USDC', 0n, STRANGER);
    const nobody = receive('SOL', 0n, null);
    const rows = activityRows([zero, nobody], BOOK);
    expect(rows.hidden.map((row) => row.entry)).toEqual([zero, nobody]);
    expect(rows.hidden[1]?.counterparty).toEqual({ kind: 'none' });
  });

  it('hides dust from an address that differs from a contact’s by a middle character, and masks it', () => {
    const poison = middleChanged(MOM.address);
    expect(poison).not.toBe(MOM.address);
    const dust = receive('USDC', 1n, poison);
    const rows = activityRows([dust], BOOK);
    expect(rows.hidden).toEqual([
      {
        entry: dust,
        counterparty: { kind: 'unknown', masked: maskAddress(poison), lookalikeOf: 'Mom' },
        link: null,
      },
    ]);
    // Above the threshold it is listed, still masked and marked as a look-alike, never by Mom's name.
    const big = receive('USDC', 5_000_000n, poison);
    expect(activityRows([big], BOOK).shown[0]?.counterparty).toEqual({
      kind: 'unknown',
      masked: maskAddress(poison),
      lookalikeOf: 'Mom',
    });
  });

  it('hides every small receive when no verified book is at hand', () => {
    const fromMom = receive('SOL', 10n, MOM.address);
    expect(activityRows([fromMom], null).hidden.map((row) => row.entry)).toEqual([fromMom]);
  });

  it('never hides what left the wallet, or a receive with one leg over the threshold', () => {
    const tinySend = send({
      legs: [{ direction: 'out', token: 'SOL', amount: '1', valueThen: null }],
    });
    expect(isSmallIncoming(tinySend)).toBe(false);
    const mixed = receive('SOL', 1n, STRANGER);
    const withUsdc = {
      ...mixed,
      legs: [
        ...mixed.legs,
        { direction: 'in' as const, token: 'USDC' as const, amount: '200000', valueThen: null },
      ],
    };
    expect(isSmallIncoming(withUsdc)).toBe(false);
  });
});

describe('counterpartyLabel', () => {
  it('names a contact only by an exact address in the verified book', () => {
    expect(counterpartyLabel(MOM.address, BOOK)).toEqual({ kind: 'contact', name: 'Mom' });
    expect(counterpartyLabel(MOM.address, null)).toEqual({
      kind: 'unknown',
      masked: maskAddress(MOM.address),
      lookalikeOf: null,
    });
    expect(counterpartyLabel(STRANGER, BOOK)).toEqual({
      kind: 'unknown',
      masked: maskAddress(STRANGER),
      lookalikeOf: null,
    });
    expect(counterpartyLabel(null, BOOK)).toEqual({ kind: 'none' });
  });

  it('masks to the first and last four characters', () => {
    const address = addressOf(9);
    expect(maskAddress(address)).toBe(`${address.slice(0, 4)}…${address.slice(-4)}`);
    expect(maskAddress(address)).not.toContain(address.slice(4, -4));
  });
});

describe('knownContactsOf', () => {
  const usable = {
    status: 'usable' as const,
    entries: [{ name: 'Mom', address: MOM.address as never, setAside: null }],
    change: 1,
    signedAt: null,
  };

  it('gives names only from a book this browser verified and found usable', () => {
    expect(knownContactsOf({ state: 'verified', book: usable })).toEqual([MOM]);
    for (const view of [
      { state: 'loading' as const },
      { state: 'failed' as const },
      { state: 'not_available' as const },
      {
        state: 'verified' as const,
        book: { status: 'unusable' as const, reason: 'signature' as const },
      },
    ]) {
      expect(knownContactsOf(view)).toBeNull();
    }
  });
});
