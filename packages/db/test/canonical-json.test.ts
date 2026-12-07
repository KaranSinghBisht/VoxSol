import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { auditHash, auditMessage, GENESIS_HASH } from '../src/audit/audit-hash.ts';
import { canonicalJson } from '../src/audit/canonical-json.ts';
import { DbError } from '../src/errors.ts';
import { isJsonValue } from '../src/json.ts';

describe('canonicalJson (RFC 8785 without fractions)', () => {
  it('sorts keys by UTF-16 code units at every depth and leaves out whitespace', () => {
    expect(canonicalJson({ b: [3, { z: null, a: true }], a: 'x', A: 1 })).toBe(
      '{"A":1,"a":"x","b":[3,{"a":true,"z":null}]}',
    );
    // RFC 8785 section 3.2.3: U+20AC sorts before U+1F600 (a surrogate pair), which sorts before U+FB33.
    expect(canonicalJson({ '\ufb33': 3, '\u{1f600}': 2, '\u20ac': 1 })).toBe(
      '{"\u20ac":1,"\u{1f600}":2,"\ufb33":3}',
    );
  });

  it('escapes strings as JSON.stringify does: control characters, quotes and backslashes only', () => {
    expect(canonicalJson('a"b\\c\n\u0001é😀')).toBe('"a\\"b\\\\c\\n\\u0001é😀"');
  });

  it('writes integers in plain decimal and refuses anything else', () => {
    expect(canonicalJson([0, -0, 42, -7, Number.MAX_SAFE_INTEGER])).toBe(
      '[0,0,42,-7,9007199254740991]',
    );
    for (const value of [0.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => canonicalJson(value)).toThrow(DbError);
    }
  });

  it('gives the same text for the same value however its keys were ordered', () => {
    expect(canonicalJson({ x: 1, y: { p: 'q', r: 's' } })).toBe(
      canonicalJson({ y: { r: 's', p: 'q' }, x: 1 }),
    );
  });
});

describe('isJsonValue', () => {
  it('accepts plain JSON and refuses what would not survive jsonb unchanged', () => {
    expect(isJsonValue({ a: ['b', 1, true, null] })).toBe(true);
    for (const value of [
      1.5,
      'nul\u0000',
      '\ud800',
      new Date(0),
      undefined,
      () => 1,
      new Map(),
      10n,
    ]) {
      expect(isJsonValue(value)).toBe(false);
    }
    let deep: unknown = 'x';
    for (let i = 0; i < 10; i += 1) deep = [deep];
    expect(isJsonValue(deep)).toBe(false);
  });
});

describe('the audit hash', () => {
  const link = {
    userId: '0b5f6f3e-2a4c-4e8b-9a1d-3c2b1a0f9e8d',
    seq: '1',
    kind: 'signature',
    proposalId: null,
    createdAt: new Date('2026-12-07T10:00:00.000Z'),
    data: { signature: '5'.repeat(88) },
    prevHash: GENESIS_HASH,
  };

  it('hashes exactly this text, version 1, so it can be checked without this code', () => {
    const message = auditMessage(link);
    expect(message).toBe(
      `{"at":"2026-12-07T10:00:00.000Z","data":{"signature":"${'5'.repeat(88)}"},"kind":"signature",` +
        `"prev":"${'0'.repeat(64)}","proposal":null,"seq":"1","user":"0b5f6f3e-2a4c-4e8b-9a1d-3c2b1a0f9e8d","v":1}`,
    );
    expect(auditHash(link)).toEqual(createHash('sha256').update(message, 'utf8').digest());
  });

  it('changes with every field it covers', () => {
    const base = auditHash(link);
    const variants = [
      { ...link, userId: '1b5f6f3e-2a4c-4e8b-9a1d-3c2b1a0f9e8d' },
      { ...link, seq: '2' },
      { ...link, kind: 'approval' },
      { ...link, proposalId: '2b5f6f3e-2a4c-4e8b-9a1d-3c2b1a0f9e8d' },
      { ...link, createdAt: new Date('2026-12-07T10:00:00.001Z') },
      { ...link, data: { signature: '6'.repeat(88) } },
      { ...link, prevHash: Buffer.alloc(32, 1) },
    ];
    for (const variant of variants) expect(auditHash(variant).equals(base)).toBe(false);
  });
});
