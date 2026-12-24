// The config account reader against bytes the program wrote, and against
// bytes it never would: a tail with two rent claimers, or one that runs past
// the end of the account, is refused rather than read.

import { describe, expect, it } from 'vitest';

import { decodeSwigState, readSwigLayout, TailKind } from '../src';
import { u16, u32 } from '../src/bytes';
import { setUpBeta } from './harness/beta';
import { patchBytes } from './harness/config-bytes';
import { accountData } from './harness/svm';

/** A tail entry: kind, version 1, value length, 4 reserved bytes, then the value. */
function entry(kind: number, value: Uint8Array): Uint8Array {
  return Uint8Array.from([kind, 1, value.length & 0xff, value.length >> 8, 0, 0, 0, 0, ...value]);
}

describe('decodeSwigState', () => {
  it('reads the rent claimer from the tail the program wrote', async () => {
    const beta = await setUpBeta({ contacts: 0 });
    const state = decodeSwigState(accountData(beta.svm, beta.plan.accounts.config));
    expect([state.rentClaimer, state.tailKinds]).toEqual([
      beta.main.address,
      [TailKind.RentClaimer],
    ]);
  });

  it('refuses a second rent claimer, and a tail entry that runs past the end', async () => {
    const beta = await setUpBeta({ contacts: 0 });
    const data = accountData(beta.svm, beta.plan.accounts.config);
    const second = Uint8Array.from([...data, ...entry(TailKind.RentClaimer, new Uint8Array(32))]);
    expect(() => decodeSwigState(second)).toThrow(RangeError);
    const cut = Uint8Array.from([
      ...data,
      ...entry(TailKind.AuthorizationLocks, new Uint8Array(8)),
    ]);
    expect(() => decodeSwigState(cut.subarray(0, cut.length - 1))).toThrow(RangeError);
    const other = Uint8Array.from([
      ...data,
      ...entry(TailKind.AuthorizationLocks, new Uint8Array(8)),
    ]);
    expect(decodeSwigState(other).tailKinds).toEqual([
      TailKind.RentClaimer,
      TailKind.AuthorizationLocks,
    ]);
  });
});

describe('bytes that are not an allowance', () => {
  const readers = { decodeSwigState, readSwigLayout };

  it('are refused by both readers: another kind of account, or one cut short', async () => {
    const beta = await setUpBeta({ contacts: 0 });
    const data = accountData(beta.svm, beta.plan.accounts.config);
    for (const [name, read] of Object.entries(readers)) {
      expect(() => read(data), name).not.toThrow();
      expect(() => read(patchBytes(data, 0, Uint8Array.of(2))), name).toThrow(TypeError);
      expect(() => read(data.subarray(0, 47)), name).toThrow(TypeError);
      expect(() => read(new Uint8Array(0)), name).toThrow(TypeError);
    }
  });

  it('are refused when a role ends outside the account, before its key, or where it starts', async () => {
    const beta = await setUpBeta({ contacts: 0 });
    const data = accountData(beta.svm, beta.plan.accounts.config);
    const role = readSwigLayout(data).roles[1];
    if (role === undefined) throw new Error('no second role');
    // A role's end is stored as an offset from byte 48.
    const endsAt = (end: number) => patchBytes(data, role.start + 12, u32(end - 48));
    const cases = {
      'past the account': endsAt(data.length + 1),
      'before its own key ends': endsAt(role.start + 16 + 31),
      'where it starts': endsAt(role.start),
      'before it starts': endsAt(role.start - 16),
      'with a key longer than the role': patchBytes(data, role.start + 2, u16(0xffff)),
    };
    for (const [name, bytes] of Object.entries(cases)) {
      for (const read of Object.values(readers))
        expect(() => read(bytes), name).toThrow(RangeError);
    }
  });
});

describe('readSwigLayout', () => {
  it('gives each header field and each role’s fields from their own bytes', async () => {
    const beta = await setUpBeta({ contacts: 0 });
    const data = accountData(beta.svm, beta.plan.accounts.config);
    const start = readSwigLayout(data).roles[1]?.start ?? 0;
    // Every field gets a value of its own, so reading a neighbour's byte shows.
    const marked = [
      [1, [201]],
      [40, [202]],
      [41, [203, 204, 205]],
      [44, [11, 12, 13, 14]],
      [start + 6, [15, 16]],
    ].reduce(
      (bytes, [at, values]) => patchBytes(bytes, at as number, Uint8Array.from(values as number[])),
      data,
    );
    const { header, roles } = readSwigLayout(marked);
    expect(header).toEqual({
      discriminator: data[0],
      bump: 201,
      id: data.slice(2, 34),
      roleCount: 2,
      nextRoleId: 2,
      walletBump: 202,
      padding: Uint8Array.of(203, 204, 205),
      subAccountCounter: 11 + 12 * 2 ** 8 + 13 * 2 ** 16 + 14 * 2 ** 24,
    });
    expect(roles[1]?.positionPadding).toBe(15 + 16 * 2 ** 8);
    expect(roles[0]?.positionPadding).toBe(0);
  });
});
