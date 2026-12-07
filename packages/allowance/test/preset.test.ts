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
  payRoleActions,
  tradeRoleActions,
  type AllowancePreset,
  type AllowanceView,
  type PresetMatch,
  type RoleView,
  type SwigAction,
  type WindowView,
} from '../src';
import { expectOk } from './harness/allowance';
import { setUpBeta, type Beta } from './harness/beta';
import { accountData, send } from './harness/svm';
import { ata, OTHER, USDC } from './harness/tokens';

let beta: Beta;

beforeEach(async () => {
  beta = await setUpBeta();
});

function match(preset: AllowancePreset = beta.plan.preset): Promise<PresetMatch> {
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
  it('passes the allowance planSetup made, naming the roles it found', async () => {
    expect(await match()).toEqual({ ok: true, roles: { trade: 1, pay: 2 } });
  });

  it('names a root, claimer or device other than the user’s', async () => {
    const other = (await generateKeyPairSigner()).address;
    const preset = beta.plan.preset;
    expect(await match({ ...preset, main: other })).toEqual({
      ok: false,
      difference: { code: 'root_key', roleId: 0 },
    });
    expect(await match({ ...preset, device: other })).toEqual({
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
    expect(await match()).toEqual({
      ok: false,
      difference: { code: 'unexpected_role', roleId: 3 },
    });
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
      expect(await match()).toEqual({ ok: false, difference });
      expectOk(await rewriteTrade((t) => tradeRoleActions(t)));
      expect((await match()).ok).toBe(true);
    }
  });

  it('names a contact added or missing', async () => {
    const preset = beta.plan.preset;
    const pay = preset.pay;
    if (pay === null) {
      expect.fail('no pay role');
    }
    const [first, ...rest] = pay.recipients;
    const firstAccount = await ata(first?.owner ?? beta.main.address, first?.mint ?? USDC);
    expect(await match({ ...preset, pay: { ...pay, recipients: rest } })).toMatchObject({
      ok: false,
      difference: { code: 'unexpected_contact', roleId: 2, destination: firstAccount },
    });
    // A fourth contact in the preset that the chain does not hold.
    const more = [...pay.recipients, { owner: beta.main.address, mint: USDC, perWindow: 1n }];
    expect(await match({ ...preset, pay: { ...pay, recipients: more } })).toMatchObject({
      ok: false,
      difference: {
        code: 'contact_missing',
        roleId: 2,
        destination: await ata(beta.main.address, USDC),
      },
    });
  });

  it('names a missing role, after Stop AI', async () => {
    expectOk(
      await asRoot(
        getRemoveRoleInstruction({ ...root(), roleId: 2, rentClaimer: beta.main.address }),
      ),
    );
    expect(await match()).toEqual({ ok: false, difference: { code: 'pay_role_missing' } });
    expectOk(
      await asRoot(
        getRemoveRoleInstruction({ ...root(), roleId: 1, rentClaimer: beta.main.address }),
      ),
    );
    expect(await match()).toEqual({ ok: false, difference: { code: 'trade_role_missing' } });
  });

  it('names a root with more than All, and anything else in the account’s tail', async () => {
    // Neither can be made through VoxSol's own builders, so the read is edited instead.
    const read = readAllowance(accountData(beta.svm, beta.plan.accounts.config), 0n);
    const preset = beta.plan.preset;
    const locked = { ...read, tailKinds: [...read.tailKinds, TailKind.AuthorizationLocks] };
    expect(await matchesPreset(locked, preset)).toEqual({
      ok: false,
      difference: { code: 'unexpected_tail' },
    });
    const roles = read.roles.map((r) =>
      r.id === 0
        ? { ...r, otherPermissions: [...r.otherPermissions, Permission.ManageAuthority] }
        : r,
    );
    expect(await matchesPreset({ ...read, roles }, preset)).toEqual({
      ok: false,
      difference: { code: 'root_permissions', roleId: 0 },
    });
    expect(await matchesPreset({ ...read, rentClaimer: null }, preset)).toEqual({
      ok: false,
      difference: { code: 'rent_claimer' },
    });
  });

  it('names a contact limit that names someone else’s account, as in the attack', async () => {
    // A server that could write {owner: Mom, tokenAccount: <attacker's>} would get the attacker
    // into the pay limit. planSetup takes no token account; here the root writes one anyway.
    const pay = beta.plan.preset.pay;
    const attacker = (await generateKeyPairSigner()).address;
    const actions = (await payRoleActions(pay ?? { windowSlots: 1n, recipients: [] })).map((a) =>
      a.kind === 'tokenRecurringDestinationLimit' && a.destination === beta.contacts[0]?.usdc
        ? { ...a, destination: attacker }
        : a,
    );
    expectOk(await asRoot(getUpdateRoleInstruction({ ...root(), roleId: 2, actions })));
    expect(await match()).toEqual({
      ok: false,
      difference: { code: 'unexpected_contact', roleId: 2, mint: USDC, destination: attacker },
    });
  });

  it('names a pay window of one slot, which would refill a contact’s cap every slot', async () => {
    const pay = beta.plan.preset.pay ?? { windowSlots: 1n, recipients: [] };
    const actions = await payRoleActions({ ...pay, windowSlots: 1n });
    expectOk(await asRoot(getUpdateRoleInstruction({ ...root(), roleId: 2, actions })));
    expect(await match()).toMatchObject({
      ok: false,
      difference: { code: 'window_length', roleId: 2 },
    });
  });

  it('names a recurring limit on the pay role, and a trade role for another program', async () => {
    const pay = beta.plan.preset.pay ?? { windowSlots: 1n, recipients: [] };
    const recurring: SwigAction = {
      kind: 'tokenRecurringLimit',
      mint: USDC,
      amount: 1n,
      window: 9n,
    };
    const actions = [...(await payRoleActions(pay)), recurring];
    expectOk(await asRoot(getUpdateRoleInstruction({ ...root(), roleId: 2, actions })));
    expect(await match()).toEqual({
      ok: false,
      difference: { code: 'unexpected_token', roleId: 2, mint: USDC },
    });
    const elsewhere = (await generateKeyPairSigner()).address;
    expectOk(
      await rewriteTrade((t) =>
        tradeRoleActions(t).map((a) => (a.kind === 'program' ? { ...a, programId: elsewhere } : a)),
      ),
    );
    expect(await match()).toEqual({
      ok: false,
      difference: { code: 'unexpected_role', roleId: 1 },
    });
  });

  it('names counters above their caps, keys of another type, and a root with more than All', async () => {
    // None of these can be written through Swig's own checks, so the read is edited.
    const read = readAllowance(accountData(beta.svm, beta.plan.accounts.config), 0n);
    const preset = beta.plan.preset;
    const edit = (id: number, change: (r: RoleView) => RoleView): AllowanceView => ({
      ...read,
      roles: read.roles.map((r) => (r.id === id ? change(r) : r)),
    });
    const over = <T extends { window: WindowView | null }>(x: T): T =>
      x.window === null ? x : { ...x, window: { ...x.window, available: x.window.limit + 1n } };
    const cases: [AllowanceView, unknown][] = [
      [
        edit(1, (r) => ({ ...r, tokens: r.tokens.map((t, i) => (i === 0 ? over(t) : t)) })),
        { code: 'window_cap', roleId: 1, mint: read.roles[1]?.tokens[0]?.mint },
      ],
      [
        edit(2, (r) => ({ ...r, contacts: r.contacts.map((c, i) => (i === 0 ? over(c) : c)) })),
        {
          code: 'window_cap',
          roleId: 2,
          mint: read.roles[2]?.contacts[0]?.mint,
          destination: read.roles[2]?.contacts[0]?.destination,
        },
      ],
      [edit(1, (r) => ({ ...r, authorityType: 2 })), { code: 'device_key', roleId: 1 }],
      [edit(0, (r) => ({ ...r, authorityType: 2 })), { code: 'root_key', roleId: 0 }],
      [
        edit(0, (r) => ({ ...r, programs: [JUPITER_PROGRAM_ADDRESS] })),
        { code: 'root_permissions', roleId: 0 },
      ],
    ];
    for (const [view, difference] of cases) {
      expect(await matchesPreset(view, preset)).toEqual({ ok: false, difference });
    }
  });
});
