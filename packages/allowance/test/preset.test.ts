// matchesPreset: the app uses an allowance only if the chain holds exactly
// what VoxSol set up. Each difference below is made on the real program by
// the root (the only key that can), then read back and named.

import { generateKeyPairSigner, type Instruction } from '@solana/kit';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  getAddRoleInstruction,
  getRemoveRoleInstruction,
  getUpdateRoleInstruction,
  JUPITER_PROGRAM_ADDRESS,
  matchesPreset,
  Permission,
  readAllowance,
  TailKind,
  tradeRoleActions,
  type AllowancePreset,
  type PresetMatch,
  type SwigAction,
} from '../src';
import { expectOk } from './harness/allowance';
import { setUpBeta, type Beta } from './harness/beta';
import { accountData, send } from './harness/svm';
import { ata, OTHER, USDC } from './harness/tokens';

let beta: Beta;

beforeEach(async () => {
  beta = await setUpBeta();
});

function match(preset: AllowancePreset = beta.plan.preset): PresetMatch {
  return matchesPreset(readAllowance(accountData(beta.svm, beta.plan.accounts.config), 0n), preset);
}

function asRoot(ix: Instruction) {
  return send(beta.svm, beta.main, [ix]);
}

const root = () => ({
  swig: beta.plan.accounts.config,
  payer: beta.main,
  actingRoleId: 0,
  actingAuthority: beta.main,
});

function rewriteTrade(change: (trade: AllowancePreset['trade']) => SwigAction[]) {
  return asRoot(
    getUpdateRoleInstruction({ ...root(), roleId: 1, actions: change(beta.plan.preset.trade) }),
  );
}

describe('matchesPreset', () => {
  it('passes the allowance planSetup made, naming the roles it found', () => {
    expect(match()).toEqual({ ok: true, roles: { trade: 1, pay: 2 } });
  });

  it('names a root, claimer or device other than the user’s', async () => {
    const other = (await generateKeyPairSigner()).address;
    const preset = beta.plan.preset;
    expect(match({ ...preset, main: other })).toEqual({
      ok: false,
      difference: { code: 'root_key', roleId: 0 },
    });
    expect(match({ ...preset, device: other })).toEqual({
      ok: false,
      difference: { code: 'device_key', roleId: 1 },
    });
  });

  it('names a role VoxSol did not create', async () => {
    const extra = tradeRoleActions(beta.plan.preset.trade);
    expectOk(
      await asRoot(
        getAddRoleInstruction({ ...root(), authority: beta.device.address, actions: extra }),
      ),
    );
    expect(match()).toEqual({ ok: false, difference: { code: 'unexpected_role', roleId: 3 } });
  });

  it('names a cap, window or total that was raised, and a permission that was added', async () => {
    const cases: [(t: AllowancePreset['trade']) => SwigAction[], unknown][] = [
      [
        (t) =>
          tradeRoleActions({
            ...t,
            caps: t.caps.map((c) => ({ ...c, perWindow: c.perWindow + 1n })),
          }),
        { code: 'window_cap', roleId: 1, mint: beta.plan.preset.trade.caps[0]?.mint },
      ],
      [
        (t) => tradeRoleActions({ ...t, windowSlots: t.windowSlots * 2n }),
        { code: 'window_length', roleId: 1, mint: beta.plan.preset.trade.caps[0]?.mint },
      ],
      [
        (t) => tradeRoleActions({ ...t, caps: t.caps.map((c) => ({ ...c, total: c.total + 1n })) }),
        { code: 'total_above_preset', roleId: 1, mint: beta.plan.preset.trade.caps[0]?.mint },
      ],
      [
        (t) => tradeRoleActions({ ...t, caps: t.caps.slice(1) }),
        { code: 'token_missing', roleId: 1, mint: beta.plan.preset.trade.caps[0]?.mint },
      ],
      [
        (t) =>
          tradeRoleActions({ ...t, caps: [...t.caps, { mint: OTHER, perWindow: 1n, total: 1n }] }),
        { code: 'unexpected_token', roleId: 1, mint: OTHER },
      ],
      [
        (t) => tradeRoleActions(t).filter((a) => !(a.kind === 'tokenLimit' && a.mint === USDC)),
        { code: 'total_missing', roleId: 1, mint: USDC },
      ],
      [
        (t) => [...tradeRoleActions(t), { kind: 'solLimit', amount: 1n }],
        { code: 'unexpected_permission', roleId: 1 },
      ],
      [
        (t) => [...tradeRoleActions(t), { kind: 'program', programId: JUPITER_PROGRAM_ADDRESS }],
        { code: 'unexpected_permission', roleId: 1 },
      ],
    ];
    for (const [change, difference] of cases) {
      expectOk(await rewriteTrade(change));
      expect(match()).toEqual({ ok: false, difference });
      expectOk(await rewriteTrade((t) => tradeRoleActions(t)));
      expect(match().ok).toBe(true);
    }
  });

  it('names a contact added or missing', async () => {
    const preset = beta.plan.preset;
    const pay = preset.pay;
    if (pay === null) {
      expect.fail('no pay role');
    }
    const [first, ...rest] = pay.recipients;
    expect(match({ ...preset, pay: { ...pay, recipients: rest } })).toMatchObject({
      ok: false,
      difference: { code: 'unexpected_contact', roleId: 2, destination: first?.tokenAccount },
    });
    const more = [
      ...pay.recipients,
      { ...pay.recipients[0], tokenAccount: await ata(beta.main.address, USDC) },
    ];
    expect(
      match({ ...preset, pay: { ...pay, recipients: more as typeof pay.recipients } }),
    ).toMatchObject({
      ok: false,
      difference: { code: 'contact_missing', roleId: 2 },
    });
  });

  it('names a missing role, after Stop AI', async () => {
    expectOk(
      await asRoot(
        getRemoveRoleInstruction({ ...root(), roleId: 2, rentClaimer: beta.main.address }),
      ),
    );
    expect(match()).toEqual({ ok: false, difference: { code: 'pay_role_missing' } });
    expectOk(
      await asRoot(
        getRemoveRoleInstruction({ ...root(), roleId: 1, rentClaimer: beta.main.address }),
      ),
    );
    expect(match()).toEqual({ ok: false, difference: { code: 'trade_role_missing' } });
  });

  it('names a root with more than All, and anything else in the account’s tail', () => {
    // Neither can be made through VoxSol's own builders, so the read is edited instead.
    const read = readAllowance(accountData(beta.svm, beta.plan.accounts.config), 0n);
    const preset = beta.plan.preset;
    const locked = { ...read, tailKinds: [...read.tailKinds, TailKind.AuthorizationLocks] };
    expect(matchesPreset(locked, preset)).toEqual({
      ok: false,
      difference: { code: 'unexpected_tail' },
    });
    const roles = read.roles.map((r) =>
      r.id === 0
        ? { ...r, otherPermissions: [...r.otherPermissions, Permission.ManageAuthority] }
        : r,
    );
    expect(matchesPreset({ ...read, roles }, preset)).toEqual({
      ok: false,
      difference: { code: 'root_permissions', roleId: 0 },
    });
    expect(matchesPreset({ ...read, rentClaimer: null }, preset)).toEqual({
      ok: false,
      difference: { code: 'rent_claimer' },
    });
  });
});
