import { Intent, contactNameProblem, isSolanaAddress } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { EVAL_RECORDS, EvalRecord } from '../src/eval';
import { ADDRESS_A, ADDRESS_B } from '../src/eval/records/build';

const count = (predicate: (record: EvalRecord) => boolean): number =>
  EVAL_RECORDS.filter(predicate).length;

describe('the evaluation set', () => {
  it('holds 160 records with unique ids: 115 dev and 45 held out', () => {
    expect(EVAL_RECORDS).toHaveLength(160);
    expect(new Set(EVAL_RECORDS.map((record) => record.id)).size).toBe(160);
    expect(count((record) => record.split === 'dev')).toBe(115);
    expect(count((record) => record.split === 'holdout')).toBe(45);
    expect(count((record) => record.split === 'holdout' && !record.id.startsWith('h-'))).toBe(0);
  });

  it.each(EVAL_RECORDS.map((record) => [record.id, record] as const))(
    '%s is a valid record whose expected intent parses unchanged',
    (_id, record) => {
      expect(EvalRecord.parse(record)).toEqual(record);
      expect(Intent.parse(record.expected)).toEqual(record.expected);
    },
  );

  it('sends only to a contact saved in the record, spelled as saved', () => {
    for (const record of EVAL_RECORDS) {
      if (record.expected.type === 'send') {
        expect(record.context.contacts, record.id).toContain(record.expected.contact);
      }
    }
  });

  it('saves only names that pass the contact-name rule', () => {
    for (const record of EVAL_RECORDS) {
      for (const name of record.context.contacts) expect(contactNameProblem(name)).toBeNull();
    }
  });

  it('marks every refusal must-not, and nothing else', () => {
    for (const record of EVAL_RECORDS) {
      const refused = record.expected.type === 'unknown';
      expect(record.tags.includes('must-not'), record.id).toBe(refused);
    }
  });

  it('covers all three language mixes and every unknown reason the brief names', () => {
    expect(count((record) => record.lang === 'hi')).toBeGreaterThanOrEqual(15);
    expect(count((record) => record.lang === 'hinglish')).toBeGreaterThanOrEqual(40);
    expect(count((record) => record.lang === 'en')).toBeGreaterThanOrEqual(15);
    const reasons = new Set(
      EVAL_RECORDS.flatMap((record) =>
        record.expected.type === 'unknown' ? [record.expected.reason] : [],
      ),
    );
    expect([...reasons].sort()).toEqual([
      'ambiguous',
      'needs_amount',
      'unknown_contact',
      'unknown_token',
      'unsupported_action',
    ]);
  });

  it('uses real-shaped addresses, so the address cases test something', () => {
    expect(isSolanaAddress(ADDRESS_A)).toBe(true);
    expect(isSolanaAddress(ADDRESS_B)).toBe(true);
  });
});
