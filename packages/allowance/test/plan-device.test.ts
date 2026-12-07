// The device key's float and a move to a new device, planned and run.

import { generateKeyPairSigner } from '@solana/kit';
import { describe, expect, it } from 'vitest';

import { planReplaceDevice, planTopUpFloat } from '../src';
import { expectOk, SOL } from './harness/allowance';
import { COMPUTE, setUpBeta } from './harness/beta';
import { expectPlanned, sendPlanned } from './harness/plan';
import { lamportsOf } from './harness/tokens';

describe('planTopUpFloat', () => {
  it('tops the device key up to the target, and says when there is nothing to do', async () => {
    const beta = await setUpBeta({ contacts: 0 });
    const input = {
      main: beta.main.address,
      device: beta.device.address,
      currentLamports: lamportsOf(beta.svm, beta.device.address),
      targetLamports: SOL / 50n,
      computeBudget: COMPUTE,
    };
    const planned = expectPlanned(planTopUpFloat(input));
    expectOk(await sendPlanned(beta.svm, planned, beta.main));
    expect(lamportsOf(beta.svm, beta.device.address)).toBe(SOL / 50n);
    expect(planned.effects).toEqual([
      { kind: 'move_sol', from: beta.main.address, to: beta.device.address, lamports: SOL / 100n },
    ]);
    expect(planned.size).toMatchInlineSnapshot(`269`);
    const full = { ...input, currentLamports: SOL / 50n };
    expect(planTopUpFloat(full)).toEqual({ ok: false, refusal: { code: 'nothing_to_do' } });
    const toSelf = { ...input, device: beta.main.address };
    expect(planTopUpFloat(toSelf)).toEqual({ ok: false, refusal: { code: 'invalid_input' } });
  });
});

describe('planReplaceDevice', () => {
  it('refuses the main wallet as the new device, and the root as a role to hand over', async () => {
    const beta = await setUpBeta({ contacts: 0 });
    const next = await generateKeyPairSigner();
    const input = {
      config: beta.plan.accounts.config,
      main: beta.main.address,
      newDevice: next.address,
      roleIds: [1],
      floatLamports: 0n,
      computeBudget: COMPUTE,
    };
    expect(planReplaceDevice(input).ok).toBe(true);
    expect(planReplaceDevice({ ...input, newDevice: beta.main.address })).toEqual({
      ok: false,
      refusal: { code: 'invalid_input' },
    });
    expect(planReplaceDevice({ ...input, roleIds: [0, 1] })).toEqual({
      ok: false,
      refusal: { code: 'invalid_input' },
    });
  });
});
