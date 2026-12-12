import { generateKeyPairSigner } from '@solana/kit';
import { findAssociatedTokenAccount } from '@voxsol/allowance';
import { mintOf } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { planEmergencyHome, planEmergencyStop, rolesRemain } from '../src/plan/exit';

describe('planEmergencyStop', () => {
  it('does nothing when there is no role to remove', async () => {
    const session = (await generateKeyPairSigner()).address;
    const config = (await generateKeyPairSigner()).address;
    const planned = planEmergencyStop({ config, session, roleIds: [0], rentClaimer: null });
    expect(planned).toEqual({ ok: false, refusal: { code: 'nothing_to_do' } });
  });

  it('removes only the first four roles and says when more remain', async () => {
    const session = (await generateKeyPairSigner()).address;
    const config = (await generateKeyPairSigner()).address;
    const request = { config, session, roleIds: [1, 2, 3, 4, 5], rentClaimer: null };
    expect(rolesRemain(request)).toBe(true);
    const planned = planEmergencyStop(request);
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(planned.value.effects.map((effect) => effect.kind)).toEqual([
      'remove_role',
      'remove_role',
      'remove_role',
      'remove_role',
    ]);
  });
});

describe('planEmergencyHome', () => {
  it('does nothing when the allowance is already at its rent', async () => {
    const session = (await generateKeyPairSigner()).address;
    const config = (await generateKeyPairSigner()).address;
    const planned = await planEmergencyHome({
      config,
      session,
      rentClaimer: null,
      tokens: [],
      unwrapSol: false,
      closeTokenAccounts: false,
      walletLamports: 890_880n,
      rentExemptMinimum: 890_880n,
    });
    expect(planned).toEqual({ ok: false, refusal: { code: 'nothing_to_do' } });
  });

  it('sends a token to this wallet and not to a rent claimer that is someone else', async () => {
    const session = (await generateKeyPairSigner()).address;
    const config = (await generateKeyPairSigner()).address;
    const other = (await generateKeyPairSigner()).address;
    const mint = mintOf('USDC');
    const planned = await planEmergencyHome({
      config,
      session,
      rentClaimer: other,
      tokens: [{ mint, decimals: 6, amount: 5n }],
      unwrapSol: true,
      closeTokenAccounts: true,
      walletLamports: 2_000_000n,
      rentExemptMinimum: 890_880n,
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const kinds = planned.value.effects.map((effect) => effect.kind);
    expect(kinds).toContain('move_token');
    expect(kinds).not.toContain('unwrap_sol');
    expect(kinds).not.toContain('close_token_account');
    const move = planned.value.effects.find((effect) => effect.kind === 'move_token');
    expect(move?.kind).toBe('move_token');
    if (move?.kind !== 'move_token') return;
    expect(move.to).toBe(await findAssociatedTokenAccount(session, mint));
  });
});
