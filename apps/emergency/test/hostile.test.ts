import { generateKeyPairSigner } from '@solana/kit';
import { getSetRentClaimerInstruction, readAllowance } from '@voxsol/allowance';
import {
  accountData,
  addRole,
  defaultTradeActions,
  expectOk,
  makeAllowance,
  send,
  sendPlanned,
} from '@voxsol/allowance/testing';
import { mintOf } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { judgeHome, judgeStop } from '../src/check/judge';
import { planEmergencyHome, planEmergencyStop } from '../src/plan/exit';
import { cleanTransaction, homeChange, stopChange, tokenDrift } from './fixture';

function removable(data: Uint8Array): number[] {
  return readAllowance(data, 0n)
    .roles.map((role) => role.id)
    .filter((id) => id > 0);
}

describe('judgeStop', () => {
  it('refuses a stop that leaves a role in place', async () => {
    const allowance = await makeAllowance();
    expectOk(await addRole(allowance, allowance.device.address, defaultTradeActions()));
    const before = accountData(allowance.svm, allowance.swig.config);
    const session = allowance.main.address;
    const result = await judgeStop({
      tx: cleanTransaction(session),
      session,
      config: allowance.swig.config,
      configBefore: before,
      configAfter: before,
      removed: removable(before),
      observed: stopChange({
        session,
        config: allowance.swig.config,
        released: 50_000n,
        configLength: before.length,
      }),
    });
    expect(result).toEqual({ ok: false, code: 'role_remains' });
  });

  it('refuses a foreign program and a token move, and accepts the stop itself', async () => {
    const allowance = await makeAllowance();
    expectOk(await addRole(allowance, allowance.device.address, defaultTradeActions()));
    const config = allowance.swig.config;
    const session = allowance.main.address;
    const before = accountData(allowance.svm, config);
    const removed = removable(before);
    const planned = planEmergencyStop({ config, session, roleIds: removed, rentClaimer: null });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expectOk(await sendPlanned(allowance.svm, planned.value, allowance.main));
    const after = accountData(allowance.svm, config);
    const stray = (await generateKeyPairSigner()).address;
    const common = { session, config, configBefore: before, configAfter: after, removed };
    const honest = stopChange({ session, config, released: 50_000n, configLength: before.length });
    const program = await judgeStop({
      ...common,
      tx: cleanTransaction(session, true),
      observed: honest,
    });
    expect(program).toEqual({ ok: false, code: 'program_not_allowed' });
    const tokens = await judgeStop({
      ...common,
      tx: cleanTransaction(session),
      observed: stopChange({
        session,
        config,
        released: 50_000n,
        configLength: before.length,
        extra: tokenDrift(mintOf('USDC'), stray, stray),
      }),
    });
    expect(tokens).toEqual({ ok: false, code: 'unexpected_tokens' });
    const passed = await judgeStop({ ...common, tx: cleanTransaction(session), observed: honest });
    expect(passed.ok).toBe(true);
  });

  it('refuses a stop whose rent goes to another account', async () => {
    const allowance = await makeAllowance();
    expectOk(await addRole(allowance, allowance.device.address, defaultTradeActions()));
    const config = allowance.swig.config;
    const session = allowance.main.address;
    const claimer = getSetRentClaimerInstruction({
      swig: config,
      payer: allowance.main,
      actingRoleId: 0,
      actingAuthority: allowance.main,
      rentClaimer: allowance.device.address,
    });
    expectOk(await send(allowance.svm, allowance.main, [claimer]));
    const before = accountData(allowance.svm, config);
    const removed = removable(before);
    const planned = planEmergencyStop({
      config,
      session,
      roleIds: removed,
      rentClaimer: allowance.device.address,
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expectOk(await sendPlanned(allowance.svm, planned.value, allowance.main));
    const after = accountData(allowance.svm, config);
    const result = await judgeStop({
      tx: cleanTransaction(session),
      session,
      config,
      configBefore: before,
      configAfter: after,
      removed,
      observed: stopChange({
        session,
        config,
        released: 50_000n,
        configLength: before.length,
        claimer: allowance.device.address,
      }),
    });
    expect(result).toEqual({ ok: false, code: 'money_elsewhere' });
  });
});

describe('judgeHome', () => {
  it('refuses a move home that delivers a token the plan did not name, and accepts the plan itself', async () => {
    const allowance = await makeAllowance();
    const session = allowance.main.address;
    const config = allowance.swig.config;
    const data = accountData(allowance.svm, config);
    const rent = allowance.svm.minimumBalanceForRentExemption(0n);
    const planned = await planEmergencyHome({
      config,
      session,
      rentClaimer: null,
      tokens: [],
      unwrapSol: false,
      closeTokenAccounts: false,
      walletLamports: rent + 80_000n,
      rentExemptMinimum: rent,
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const move = planned.value.effects.find((effect) => effect.kind === 'move_sol');
    expect(move?.kind).toBe('move_sol');
    if (move?.kind !== 'move_sol') return;
    const stray = (await generateKeyPairSigner()).address;
    const input = {
      tx: cleanTransaction(session, false, 'home'),
      session,
      config,
      configBefore: data,
      configAfter: data,
      effects: planned.value.effects,
      rentExemptMinimum: rent,
      tokenRent: 0n,
      before: new Map(),
    };
    const passed = await judgeHome({
      ...input,
      observed: homeChange({
        session,
        config,
        wallet: move.from,
        solHome: move.lamports,
        rent,
        configLength: data.length,
      }),
    });
    expect(passed.ok).toBe(true);
    const drifted = await judgeHome({
      ...input,
      observed: homeChange({
        session,
        config,
        wallet: move.from,
        solHome: move.lamports,
        rent,
        configLength: data.length,
        extra: tokenDrift(mintOf('USDC'), stray, stray),
      }),
    });
    expect(drifted).toEqual({ ok: false, code: 'unexpected_tokens' });
  });
});
