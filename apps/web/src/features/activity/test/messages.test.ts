import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { SECTIONS } from '@/features/auth/section-switch';
import { statusKey, titleKey, type StatusKey, type TitleKey } from '../activity-format';
import { ENTRY_KINDS, ENTRY_STATUSES, FAILURE_KINDS, type ActivityEntry } from '../contract';
import { send } from './entries';

const CATALOGS = { en, hi } as const;
const EM_DASH = String.fromCodePoint(0x2014);

/** Every key path under a node, as "a.b.c". */
function keysOf(node: unknown, prefix = ''): string[] {
  if (typeof node !== 'object' || node === null) return [prefix];
  return Object.entries(node).flatMap(([key, value]) =>
    keysOf(value, prefix === '' ? key : `${prefix}.${key}`),
  );
}

const EVERY_ENTRY: ActivityEntry[] = ENTRY_KINDS.flatMap((kind) =>
  ENTRY_STATUSES.flatMap((status) =>
    [...FAILURE_KINDS, null].map((failure) => send({ kind, status, failure })),
  ),
);
const everyStatus = (): StatusKey[] => [...new Set(EVERY_ENTRY.map(statusKey))];
const everyTitle = (): TitleKey[] => [...new Set(EVERY_ENTRY.map(titleKey))];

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
      for (const key of everyTitle()) expect(t(`kind.${key}`)).not.toContain('Activity.');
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

describe('money that moved to or from the AI allowance, or that the AI spent', () => {
  it('is never worded as a sale, nor as money that left the user, in both languages', () => {
    for (const key of ['between_wallets', 'to_allowance', 'from_allowance'] as const) {
      expect(en.Activity.kind[key]).toMatch(/your AI allowance \(not a sale\)$/u);
      expect(hi.Activity.kind[key]).toMatch(/AI allowance.*\(बिक्री नहीं\)$/u);
    }
    expect(en.Activity.kind.to_allowance).toMatch(/^To /u);
    expect(en.Activity.kind.from_allowance).toMatch(/^Back from /u);
  });

  it('says it was the AI that spent, and whose money it spent', () => {
    for (const kind of ['allowance_send', 'allowance_swap'] as const) {
      expect(en.Activity.kind[kind]).toMatch(/ by your AI$/u);
      expect(hi.Activity.kind[kind]).toMatch(/^आपके AI ने /u);
      expect(en.Activity.status.final[kind]).toContain('your AI allowance');
      expect(hi.Activity.status.final[kind]).toContain('आपके AI allowance');
    }
  });
});
