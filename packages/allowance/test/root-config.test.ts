// checkRootStop and checkRootHome over the account bytes. A change the
// program will not make is an edited copy of those bytes, and the test says so.

import { expect, it } from 'vitest';

import {
  Permission,
  checkRootHome,
  checkRootStop,
  planMoveHome,
  planStopAi,
  planStopAndHome,
  readAllowance,
  readSwigLayout,
  type HomeInput,
  type StopInput,
} from '../src';
import { addressBytes, readU16, readU32, u32 } from '../src/bytes';
import { expectOk } from './harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { patchActionU64, patchBytes, widenAction } from './harness/config-bytes';
import { expectPlanned, sendPlanned } from './harness/plan';
import { accountData } from './harness/svm';
import { lamportsOf, tokenBalance, USDC, USDT } from './harness/tokens';
import { ata } from './harness/tokens';

const LATE = 478_662_423n;

function dataOf(beta: Beta): Uint8Array {
  return accountData(beta.svm, beta.plan.accounts.config);
}

function stopInput(beta: Beta, roleIds: number[]): StopInput {
  return {
    config: beta.plan.accounts.config,
    by: 'main',
    key: beta.main.address,
    roleIds,
    rentClaimer: beta.main.address,
    computeBudget: COMPUTE,
  };
}

async function homeInput(beta: Beta, change: Partial<HomeInput> = {}): Promise<HomeInput> {
  const wallet = beta.plan.accounts.wallet;
  return {
    config: beta.plan.accounts.config,
    main: beta.main.address,
    tokens: [
      { mint: USDC, decimals: 6, amount: tokenBalance(beta.svm, await ata(wallet, USDC)) },
      { mint: USDT, decimals: 6, amount: tokenBalance(beta.svm, await ata(wallet, USDT)) },
    ],
    unwrapSol: true,
    closeTokenAccounts: true,
    walletLamports: lamportsOf(beta.svm, wallet),
    rentExemptMinimum: beta.svm.minimumBalanceForRentExemption(0n),
    computeBudget: COMPUTE,
    ...change,
  };
}

function headerExceptCount(data: Uint8Array): Uint8Array {
  const copy = new Uint8Array(data.subarray(0, 48));
  copy[34] = 0;
  copy[35] = 0;
  return copy;
}

function span(data: Uint8Array, id: number) {
  const found = readSwigLayout(data).roles.find((role) => role.id === id);
  if (found === undefined) throw new Error('no role ' + String(id));
  return found;
}

function slice(data: Uint8Array, start: number, end: number): Uint8Array {
  return data.slice(start, end);
}

function patchClaimer(data: Uint8Array, who: Uint8Array): Uint8Array {
  const copy = new Uint8Array(data);
  let cursor = readSwigLayout(copy).tailStart;
  while (cursor < copy.length) {
    const kind = copy[cursor] ?? 0;
    const valueLength = readU16(copy, cursor + 2);
    if (kind === 1) {
      copy.set(who, cursor + 8);
      return copy;
    }
    cursor += 8 + valueLength;
  }
  throw new Error('no rent claimer');
}

function appendTail(data: Uint8Array): Uint8Array {
  const extra = new Uint8Array(8);
  extra[0] = 4;
  const out = new Uint8Array(data.length + extra.length);
  out.set(data);
  out.set(extra, data.length);
  return out;
}

it('a Stop removes exactly the named roles and leaves the rest untouched', async () => {
  const both = await setUpBeta();
  const beforeBoth = dataOf(both);
  const stopBoth = expectPlanned(planStopAi(stopInput(both, [1, 2])));
  expectOk(await sendPlanned(both.svm, stopBoth, both.main));
  const afterBoth = dataOf(both);
  expect(readU32(afterBoth, 36)).toBe(readU32(beforeBoth, 36));
  expect(checkRootStop(beforeBoth, afterBoth, [1, 2])).toEqual({ ok: true, value: { kept: [0] } });

  const one = await setUpBeta();
  const before = dataOf(one);
  expectOk(await sendPlanned(one.svm, expectPlanned(planStopAi(stopInput(one, [1]))), one.main));
  const after = dataOf(one);
  expect(checkRootStop(before, after, [1])).toEqual({ ok: true, value: { kept: [0, 2] } });
  expect(headerExceptCount(before)).toEqual(headerExceptCount(after));
  expect(readU16(after, 34)).toBe(readU16(before, 34) - 1);
  expect(readU32(before, 36)).toBe(readU32(after, 36));
  const role0Before = span(before, 0);
  const role0After = span(after, 0);
  expect(role0Before.boundary).toBe(role0After.boundary);
  expect(slice(before, role0Before.start, role0Before.end)).toEqual(
    slice(after, role0After.start, role0After.end),
  );
  const role2Before = span(before, 2);
  const role2After = span(after, 2);
  expect(role2Before.boundary).not.toBe(role2After.boundary);
  expect(slice(before, role2Before.start, role2Before.start + 12)).toEqual(
    slice(after, role2After.start, role2After.start + 12),
  );
  expect(slice(before, role2Before.start + 16, role2Before.end)).toEqual(
    slice(after, role2After.start + 16, role2After.end),
  );

  const limit = patchActionU64(after, 2, Permission.TokenRecurringDestinationLimit, 88, 1n);
  const honestLate = readAllowance(after, LATE);
  const hiddenLate = readAllowance(limit, LATE);
  expect(hiddenLate).toEqual(honestLate);
  expect(checkRootStop(before, limit, [1])).toEqual({ ok: false, reason: 'role_changed' });

  const padding = patchBytes(after, role2After.start + 6, Uint8Array.of(1, 0));
  expect(checkRootStop(before, padding, [1])).toEqual({ ok: false, reason: 'role_changed' });
  const rootKey = patchBytes(after, role0After.start + 16, addressBytes(one.device.address));
  expect(checkRootStop(before, rootKey, [1])).toEqual({ ok: false, reason: 'root_changed' });
  // The owner's key is the same, but what it may do is not.
  const rootRule = patchBytes(after, role0After.end - 8, Uint8Array.of(1));
  expect(checkRootStop(before, rootRule, [1])).toEqual({ ok: false, reason: 'role_changed' });
  const bumped = patchBytes(after, 1, Uint8Array.of((after[1] ?? 0) ^ 1));
  expect(checkRootStop(before, bumped, [1])).toEqual({ ok: false, reason: 'header_changed' });
  const claimer = patchClaimer(after, addressBytes(one.device.address));
  expect(checkRootStop(before, claimer, [1])).toEqual({
    ok: false,
    reason: 'rent_claimer_changed',
  });
  expect(checkRootStop(before, appendTail(after), [1])).toEqual({
    ok: false,
    reason: 'tail_changed',
  });
  const nextId = new Uint8Array(after);
  nextId.set(u32(readU32(after, 36) + 1), 36);
  expect(checkRootStop(before, nextId, [1])).toEqual({ ok: false, reason: 'next_id_changed' });
  const renamed = new Uint8Array(after);
  renamed.set(u32(9), role2After.start + 8);
  expect(checkRootStop(before, renamed, [1])).toEqual({ ok: false, reason: 'unexpected_role' });
  const widened = widenAction(after, 2, Permission.TokenLimit);
  expect(readAllowance(widened, 0n)).toEqual(readAllowance(after, 0n));
  expect(checkRootStop(before, widened, [1])).toEqual({ ok: false, reason: 'role_changed' });
  const flip = (at: number) => patchBytes(after, at, Uint8Array.of((after[at] ?? 0) ^ 1));
  for (const at of [0, 2, 40, 41, 44]) {
    expect(checkRootStop(before, flip(at), [1])).toEqual({ ok: false, reason: 'header_changed' });
  }
  expect(checkRootStop(before.subarray(0, 47), after, [1])).toEqual({
    ok: false,
    reason: 'invalid_expected',
  });
  expect(checkRootStop(before, after.subarray(0, 47), [1])).toEqual({
    ok: false,
    reason: 'invalid_expected',
  });
  expect(checkRootHome(before.subarray(0, 47), after)).toEqual({
    ok: false,
    reason: 'invalid_expected',
  });
  expect(checkRootHome(before, after.subarray(0, 47))).toEqual({
    ok: false,
    reason: 'invalid_expected',
  });

  expect(checkRootStop(before, before, [1])).toEqual({ ok: false, reason: 'role_remains' });
  expect(checkRootStop(before, after, [])).toEqual({ ok: false, reason: 'invalid_expected' });
  expect(checkRootStop(before, before, [])).toEqual({ ok: false, reason: 'invalid_expected' });
  expect(checkRootStop(before, after, [2])).toEqual({ ok: false, reason: 'role_remains' });
  expect(checkRootStop(before, after, [0])).toEqual({ ok: false, reason: 'removes_root' });
  expect(checkRootStop(before, after, [1, 1])).toEqual({ ok: false, reason: 'duplicate_role' });
  expect(checkRootStop(before, after, [9])).toEqual({ ok: false, reason: 'role_not_present' });
  expect(checkRootStop(before, after, [1.5])).toEqual({ ok: false, reason: 'invalid_expected' });
});

it('a Move home leaves the config alone, and a packed stop does not', async () => {
  const beta = await setUpBeta();
  const before = dataOf(beta);
  const home = expectPlanned(await planMoveHome(await homeInput(beta)));
  expectOk(await sendPlanned(beta.svm, home, beta.main));
  const after = dataOf(beta);
  expect(checkRootHome(before, after)).toEqual({
    ok: true,
    value: { kept: readSwigLayout(before).roles.map((role) => role.id) },
  });
  const role = span(after, 1);
  const changed = patchBytes(after, role.start + 6, Uint8Array.of(1, 0));
  expect(checkRootHome(before, changed)).toEqual({ ok: false, reason: 'role_changed' });
  const rootKey = patchBytes(after, span(after, 0).start + 16, addressBytes(beta.device.address));
  expect(checkRootHome(before, rootKey)).toEqual({ ok: false, reason: 'root_changed' });

  const packed = await setUpBeta();
  const packedBefore = dataOf(packed);
  const plan = expectPlanned(
    await planStopAndHome({ stop: stopInput(packed, [1, 2]), home: await homeInput(packed) }),
  );
  expect(plan).toHaveLength(1);
  const tx = plan[0];
  if (tx === undefined) throw new Error('no packed transaction');
  expectOk(await sendPlanned(packed.svm, tx, packed.main));
  const packedAfter = dataOf(packed);
  expect(checkRootStop(packedBefore, packedAfter, [1, 2])).toEqual({
    ok: true,
    value: { kept: [0] },
  });
  expect(checkRootHome(packedBefore, packedAfter)).toEqual({ ok: false, reason: 'role_removed' });
});
