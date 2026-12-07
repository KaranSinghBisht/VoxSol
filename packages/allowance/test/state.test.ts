// The config account reader against bytes the program wrote, and against
// bytes it never would: a tail with two rent claimers, or one that runs past
// the end of the account, is refused rather than read.

import { describe, expect, it } from 'vitest';

import { decodeSwigState, TailKind } from '../src';
import { setUpBeta } from './harness/beta';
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
