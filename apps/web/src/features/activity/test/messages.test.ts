import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { SECTIONS } from '@/features/auth/section-switch';
import { isMoveBetweenOwnWallets, otherOwnWallets } from '../between-wallets';
import { statusKey, type StatusKey } from '../activity-format';
import { ENTRY_KINDS, ENTRY_STATUSES, FAILURE_KINDS, type ActivityEntry } from '../contract';
import { addressOf, send } from './entries';

const CATALOGS = { en, hi } as const;
const EM_DASH = String.fromCodePoint(0x2014);

/** Every key path under a node, as "a.b.c". */
function keysOf(node: unknown, prefix = ''): string[] {
  if (typeof node !== 'object' || node === null) return [prefix];
  return Object.entries(node).flatMap(([key, value]) =>
    keysOf(value, prefix === '' ? key : `${prefix}.${key}`),
  );
}

function everyStatus(): StatusKey[] {
  const entries: ActivityEntry[] = ENTRY_KINDS.flatMap((kind) =>
    ENTRY_STATUSES.flatMap((status) =>
      [...FAILURE_KINDS, null].map((failure) => send({ kind, status, failure })),
    ),
  );
  return [...new Set(entries.map(statusKey))];
}

describe('Activity’s words', () => {
  it('exist in English and Hindi with the same keys, and no em dash', () => {
    expect(keysOf(hi.Activity).sort()).toEqual(keysOf(en.Activity).sort());
    expect(JSON.stringify(en.Activity)).not.toContain(EM_DASH);
    expect(JSON.stringify(hi.Activity)).not.toContain(EM_DASH);
    // The section switch names Activity by its title (section-switch.tsx).
    expect(SECTIONS).toContain('activity');
    expect(Object.keys(en.Sections)).not.toContain('activity');
    expect(en.Activity.title).toBe('Activity');
    expect(hi.Activity.title).toBe('गतिविधि');
  });

  it.each(Object.keys(CATALOGS) as (keyof typeof CATALOGS)[])(
    'have a sentence for every kind and status (%s)',
    (locale) => {
      const t = createTranslator({ locale, messages: CATALOGS[locale], namespace: 'Activity' });
      for (const kind of ENTRY_KINDS) expect(t(`kind.${kind}`)).not.toBe(`Activity.kind.${kind}`);
      for (const key of everyStatus()) expect(t(`status.${key}`)).not.toContain('Activity.');
    },
  );

  it.each(Object.keys(CATALOGS) as (keyof typeof CATALOGS)[])(
    'use the send flow’s outcome sentences word for word (%s)',
    (locale) => {
      const { Activity, Send } = CATALOGS[locale];
      expect(Activity.status.final.send).toBe(Send.sent);
      expect(Activity.status.submitted).toBe(Send.confirming);
      expect(Activity.status.failedLanded).toBe(Send.failed.transaction_failed);
      // "Nothing left your wallet", as the send flow says it, ends the never-landed sentence.
      const nothingLeft = Send.failed.expired_unlanded.split(/(?<=[.।])\s/u).at(-1) ?? '';
      expect(nothingLeft.length).toBeGreaterThan(5);
      expect(Activity.status.failedNeverLanded.endsWith(nothingLeft)).toBe(true);
    },
  );
});

describe('moves between the user’s own wallets', () => {
  it('are named so, and never as a sale, in both languages', () => {
    expect(en.Activity.kind.between_wallets).toBe('Between your wallets (not a sale)');
    expect(hi.Activity.kind.between_wallets).toBe('आपके अपने वॉलेट के बीच (बिक्री नहीं)');
  });

  it('are not detected for anyone until the allowance exists', () => {
    expect(otherOwnWallets()).toEqual([]);
    for (const counterparty of [addressOf(1), addressOf(2), null]) {
      expect(isMoveBetweenOwnWallets(counterparty, otherOwnWallets())).toBe(false);
    }
  });

  it('match the allowance wallet once there is one', () => {
    const allowance = addressOf(3);
    expect(isMoveBetweenOwnWallets(allowance, [allowance])).toBe(true);
    expect(isMoveBetweenOwnWallets(addressOf(4), [allowance])).toBe(false);
    expect(isMoveBetweenOwnWallets(null, [allowance])).toBe(false);
  });
});
