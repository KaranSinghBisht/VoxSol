// What the real program stores, read back from LiteSVM. A hand-written
// counter the program accepts is then refused by the checks. Byte edits the
// program will not write are marked as edits.

import { expect, it } from 'vitest';

import { encodeActions, Permission, type DecodedAction } from '../src/actions';
import { addressBytes, concatBytes, readU16, readU32, u16, u32, u64, u8 } from '../src/bytes';
import { getAddRoleInstruction, getRemoveRoleInstruction } from '../src/instructions/roles';
import { AuthorityType, SWIG_PROGRAM_ADDRESS } from '../src/program';
import { payRoleActions, tradeRoleActions } from '../src/presets';
import { decodeSwigState, readSwigLayout } from '../src/state';
import {
  checkRootHome,
  checkRootStop,
  checkStoredCaps,
  matchesPreset,
  matchesSetupStep,
  readAllowance,
} from '../src';
import { setUpBeta, type Beta } from './harness/beta';
import {
  actionU64,
  appendRolePadding,
  findAction,
  patchActionU64,
  patchBytes,
  widenAction,
} from './harness/config-bytes';
import { accountData, send, type Outcome } from './harness/svm';

const LATE = 478_662_423n;
const U64_MAX = (1n << 64n) - 1n;
const BOTH = { trade: true, pay: true } as const;

function patchEncoded(
  actions: Uint8Array,
  permission: number,
  bodyOffset: number,
  value: bigint,
): Uint8Array {
  const out = new Uint8Array(actions);
  let cursor = 0;
  while (cursor < out.length) {
    const perm = readU16(out, cursor);
    const boundary = readU32(out, cursor + 4);
    if (perm === permission) {
      out.set(u64(value), cursor + 8 + bodyOffset);
      return out;
    }
    cursor = boundary;
  }
  throw new Error('no permission ' + String(permission));
}

function countActions(actions: Uint8Array): number {
  let cursor = 0;
  let count = 0;
  while (cursor < actions.length) {
    cursor = readU32(actions, cursor + 4);
    count += 1;
  }
  return count;
}

function addWith(actions: Uint8Array, beta: Beta): Promise<Outcome> {
  const data = concatBytes([
    u16(1),
    u16(32),
    u16(actions.length),
    u16(AuthorityType.Ed25519),
    u8(countActions(actions)),
    new Uint8Array(3),
    u32(0),
    addressBytes(beta.device.address),
    actions,
    u8(3),
  ]);
  return send(beta.svm, beta.main, [
    {
      programAddress: SWIG_PROGRAM_ADDRESS,
      accounts: getAddRoleInstruction({
        swig: beta.plan.accounts.config,
        payer: beta.main,
        actingRoleId: 0,
        actingAuthority: beta.main,
        authority: beta.device.address,
        actions: [{ kind: 'all' }],
      }).accounts,
      data,
    },
  ]);
}

function configOf(beta: Beta): Uint8Array {
  return accountData(beta.svm, beta.plan.accounts.config);
}

function span(data: Uint8Array, id: number) {
  const found = readSwigLayout(data).roles.find((role) => role.id === id);
  if (found === undefined) throw new Error('no role ' + String(id));
  return found;
}

function sliceOf(data: Uint8Array, start: number, end: number): Uint8Array {
  return data.slice(start, end);
}

function firstDestination(
  data: Uint8Array,
): Extract<DecodedAction, { kind: 'tokenRecurringDestinationLimit' }> {
  const role = decodeSwigState(data).roles.at(-1);
  const action = role?.actions.find((item) => item.kind === 'tokenRecurringDestinationLimit');
  if (action === undefined) throw new Error('no destination limit');
  return action;
}

function refusedBuiltin(outcome: Outcome): void {
  expect(outcome.ok).toBe(false);
  if (outcome.ok) return;
  expect(outcome.custom).toBeNull();
  expect(outcome.builtin).toBe('InvalidInstructionData');
}

it('a fresh role stores current equal to its limit and lastReset 0', async () => {
  const beta = await setUpBeta();
  const data = configOf(beta);
  for (const role of decodeSwigState(data).roles) {
    for (const action of role.actions) {
      if (
        action.kind !== 'tokenRecurringLimit' &&
        action.kind !== 'tokenRecurringDestinationLimit'
      ) {
        continue;
      }
      expect(action.current).toBe(action.limit);
      expect(action.lastReset).toBe(0n);
      expect(action.window > 0n).toBe(true);
    }
  }
  expect(checkStoredCaps(data)).toEqual({ ok: true });
});

it('removing a role rewrites later boundaries and keeps the action bytes', async () => {
  const beta = await setUpBeta();
  const before = configOf(beta);
  const removed = await send(beta.svm, beta.main, [
    getRemoveRoleInstruction({
      swig: beta.plan.accounts.config,
      payer: beta.main,
      actingRoleId: 0,
      actingAuthority: beta.main,
      roleId: 1,
      rentClaimer: beta.main.address,
    }),
  ]);
  expect(removed.ok).toBe(true);
  const after = configOf(beta);
  const role0Before = span(before, 0);
  const role0After = span(after, 0);
  expect(sliceOf(before, role0Before.start, role0Before.end)).toEqual(
    sliceOf(after, role0After.start, role0After.end),
  );
  const role2Before = span(before, 2);
  const role2After = span(after, 2);
  expect(role2Before.boundary).not.toBe(role2After.boundary);
  expect(sliceOf(before, role2Before.start, role2Before.start + 12)).toEqual(
    sliceOf(after, role2After.start, role2After.start + 12),
  );
  expect(sliceOf(before, role2Before.start + 16, role2Before.end)).toEqual(
    sliceOf(after, role2After.start + 16, role2After.end),
  );
  expect(checkRootStop(before, after, [1])).toEqual({ ok: true, value: { kept: [0, 2] } });
});

it('AddAuthority refuses a bad token recurring counter and stores a destination one', async () => {
  const source = await setUpBeta();
  const pay = source.plan.preset.pay;
  if (pay === null) throw new Error('no pay');
  const trade = encodeActions(tradeRoleActions(source.plan.preset.trade));
  const destination = encodeActions(await payRoleActions(pay));
  const tries: [string, Uint8Array, 'refuse' | 'current' | 'reset'][] = [
    [
      'trade current max',
      patchEncoded(trade, Permission.TokenRecurringLimit, 48, U64_MAX),
      'refuse',
    ],
    ['trade current one', patchEncoded(trade, Permission.TokenRecurringLimit, 48, 1n), 'refuse'],
    ['trade reset 7', patchEncoded(trade, Permission.TokenRecurringLimit, 56, 7n), 'refuse'],
    ['trade window 0', patchEncoded(trade, Permission.TokenRecurringLimit, 32, 0n), 'refuse'],
    [
      'pay current max',
      patchEncoded(destination, Permission.TokenRecurringDestinationLimit, 88, U64_MAX),
      'refuse',
    ],
    [
      'pay window 0',
      patchEncoded(destination, Permission.TokenRecurringDestinationLimit, 72, 0n),
      'refuse',
    ],
    [
      'pay current 1',
      patchEncoded(destination, Permission.TokenRecurringDestinationLimit, 88, 1n),
      'current',
    ],
    [
      'pay reset max',
      patchEncoded(destination, Permission.TokenRecurringDestinationLimit, 80, U64_MAX),
      'reset',
    ],
  ];
  for (const [, actions, expectKind] of tries) {
    const host = await setUpBeta({ contacts: 0, tradeTokens: 1 });
    const outcome = await addWith(actions, host);
    if (expectKind === 'refuse') {
      refusedBuiltin(outcome);
      continue;
    }
    expect(outcome.ok).toBe(true);
    const stored = firstDestination(configOf(host));
    if (expectKind === 'current') {
      expect(stored.current).toBe(1n);
      expect(stored.lastReset).toBe(0n);
      expect(stored.current < stored.limit).toBe(true);
    } else {
      expect(stored.lastReset).toBe(U64_MAX);
      expect(stored.current).toBe(stored.limit);
    }
  }
});

it('the checks refuse a destination counter a late read hides', async () => {
  const beta = await setUpBeta();
  const pay = beta.plan.preset.pay;
  if (pay === null) throw new Error('no pay');
  const removed = await send(beta.svm, beta.main, [
    getRemoveRoleInstruction({
      swig: beta.plan.accounts.config,
      payer: beta.main,
      actingRoleId: 0,
      actingAuthority: beta.main,
      roleId: 2,
      rentClaimer: beta.main.address,
    }),
  ]);
  expect(removed.ok).toBe(true);
  const actions = patchEncoded(
    encodeActions(await payRoleActions(pay)),
    Permission.TokenRecurringDestinationLimit,
    88,
    1n,
  );
  const added = await addWith(actions, beta);
  expect(added.ok).toBe(true);
  const stored = configOf(beta);
  const action = firstDestination(stored);
  const roleId = decodeSwigState(stored).roles.at(-1)?.id;
  if (roleId === undefined) throw new Error('no added role');
  const restored = patchActionU64(
    stored,
    roleId,
    Permission.TokenRecurringDestinationLimit,
    88,
    action.limit,
  );
  expect(readAllowance(stored, LATE)).toEqual(readAllowance(restored, LATE));
  expect(readAllowance(stored, 0n)).not.toEqual(readAllowance(restored, 0n));
  expect(await matchesSetupStep(stored, beta.plan.preset, BOTH)).toMatchObject({
    ok: false,
    difference: { code: 'counter_not_zero' },
  });
  expect(await matchesSetupStep(restored, beta.plan.preset, BOTH)).toMatchObject({ ok: true });
  expect(checkRootHome(restored, stored)).toEqual({ ok: false, reason: 'role_changed' });
  expect(checkStoredCaps(stored)).toEqual({ ok: true });
});

it('a stored counter above its limit is invisible to matchesPreset at a late slot', async () => {
  const beta = await setUpBeta();
  const preset = beta.plan.preset;
  const data = configOf(beta);
  const amount = actionU64(data, 1, Permission.TokenRecurringLimit, 40);
  const over = patchActionU64(data, 1, Permission.TokenRecurringLimit, 48, amount + 1n);
  expect(readAllowance(over, LATE)).toEqual(readAllowance(data, LATE));
  expect(await matchesPreset(readAllowance(over, LATE), preset)).toMatchObject({ ok: true });
  expect(await matchesPreset(readAllowance(over, 0n), preset)).toMatchObject({
    ok: false,
    difference: { code: 'window_cap', roleId: 1 },
  });
  expect(checkStoredCaps(over)).toEqual({
    ok: false,
    difference: {
      code: 'window_cap',
      roleId: 1,
      mint: readAllowance(data, 0n).roles[1]?.tokens[0]?.mint,
    },
  });
  const destLimit = actionU64(data, 2, Permission.TokenRecurringDestinationLimit, 64);
  const destOver = patchActionU64(
    data,
    2,
    Permission.TokenRecurringDestinationLimit,
    88,
    destLimit + 1n,
  );
  const dest = decodeSwigState(destOver)
    .roles.find((role) => role.id === 2)
    ?.actions.find((item) => item.kind === 'tokenRecurringDestinationLimit');
  if (dest === undefined) throw new Error('no dest');
  expect(checkStoredCaps(destOver)).toEqual({
    ok: false,
    difference: { code: 'window_cap', roleId: 2, mint: dest.mint, destination: dest.destination },
  });
  const sol = new Uint8Array(data);
  const tokenAction = findAction(sol, 1, Permission.TokenRecurringLimit);
  if (tokenAction === null) throw new Error('no token action');
  sol.set(u16(Permission.SolRecurringLimit), tokenAction.header);
  sol.set(u64(1n), tokenAction.body);
  sol.set(u64(1000n), tokenAction.body + 8);
  sol.set(u64(0n), tokenAction.body + 16);
  sol.set(u64(2n), tokenAction.body + 24);
  const solCap = checkStoredCaps(sol);
  expect(solCap.ok).toBe(false);
  if (!solCap.ok) {
    expect(Object.hasOwn(solCap.difference, 'mint')).toBe(false);
    expect(Object.hasOwn(solCap.difference, 'destination')).toBe(false);
    expect(solCap.difference).toEqual({ code: 'window_cap', roleId: 1 });
  }
  const honest = new Uint8Array(data);
  const honestAction = findAction(honest, 1, Permission.TokenRecurringLimit);
  if (honestAction === null) throw new Error('no token action');
  honest.set(u16(Permission.SolRecurringLimit), honestAction.header);
  honest.set(u64(5n), honestAction.body);
  honest.set(u64(1000n), honestAction.body + 8);
  honest.set(u64(0n), honestAction.body + 16);
  honest.set(u64(5n), honestAction.body + 24);
  expect(checkStoredCaps(honest)).toEqual({ ok: true });
});

it('refuses a second root, a repeated limit, and an action length the view ignores', async () => {
  const beta = await setUpBeta();
  const preset = beta.plan.preset;
  const data = configOf(beta);
  expect(await matchesSetupStep(data, preset, BOTH)).toMatchObject({ ok: true });
  const second = span(data, 2);
  const rooted = patchBytes(data, second.start + 8, u32(0));
  expect(await matchesSetupStep(rooted, preset, BOTH)).toEqual({
    ok: false,
    difference: { code: 'unexpected_role', roleId: 0 },
  });
  const first = findAction(data, 1, Permission.TokenLimit, 0);
  const other = findAction(data, 1, Permission.TokenLimit, 1);
  if (first === null || other === null) throw new Error('need two token limits');
  const duplicated = new Uint8Array(data);
  duplicated.set(data.subarray(first.body, first.body + 32), other.body);
  expect(readAllowance(duplicated, 0n).roles.find((role) => role.id === 1)).toBeDefined();
  expect(await matchesSetupStep(duplicated, preset, BOTH)).toMatchObject({
    ok: false,
    difference: { code: 'unexpected_token', roleId: 1 },
  });
  const widened = widenAction(data, 1, Permission.TokenLimit);
  expect(readAllowance(widened, 0n)).toEqual(readAllowance(data, 0n));
  expect(await matchesSetupStep(widened, preset, BOTH)).toEqual({
    ok: false,
    difference: { code: 'unexpected_permission', roleId: 1 },
  });

  const firstRec = findAction(data, 1, Permission.TokenRecurringLimit, 0);
  const secondRec = findAction(data, 1, Permission.TokenRecurringLimit, 1);
  if (firstRec === null || secondRec === null) throw new Error('need two recurring limits');
  const repeatedRecurring = new Uint8Array(data);
  repeatedRecurring.set(data.subarray(firstRec.body, firstRec.body + 32), secondRec.body);
  expect(await matchesSetupStep(repeatedRecurring, preset, BOTH)).toMatchObject({
    ok: false,
    difference: { code: 'unexpected_token', roleId: 1 },
  });
  const firstDest = findAction(data, 2, Permission.TokenRecurringDestinationLimit, 0);
  const secondDest = findAction(data, 2, Permission.TokenRecurringDestinationLimit, 1);
  if (firstDest === null || secondDest === null) throw new Error('need two destination limits');
  const repeatedDest = new Uint8Array(data);
  repeatedDest.set(data.subarray(firstDest.body, firstDest.body + 64), secondDest.body);
  expect(await matchesSetupStep(repeatedDest, preset, BOTH)).toMatchObject({
    ok: false,
    difference: { code: 'unexpected_token', roleId: 2 },
  });

  const padded = appendRolePadding(data, 1);
  expect(readAllowance(padded, 0n)).toEqual(readAllowance(data, 0n));
  expect(await matchesSetupStep(padded, preset, BOTH)).toEqual({
    ok: false,
    difference: { code: 'unexpected_permission', roleId: 1 },
  });

  const rootAt = span(data, 0).start;
  const missingBefore = patchBytes(data, rootAt + 8, u32(7));
  expect(checkRootStop(missingBefore, data, [1])).toEqual({ ok: false, reason: 'root_changed' });
  const missingAfter = patchBytes(data, rootAt + 8, u32(7));
  expect(checkRootStop(data, missingAfter, [1])).toEqual({ ok: false, reason: 'root_changed' });
  const badBoundary = patchBytes(data, rootAt + 12, u32(0xffffffff));
  expect(checkRootStop(badBoundary, badBoundary, [1])).toEqual({
    ok: false,
    reason: 'invalid_expected',
  });
});
