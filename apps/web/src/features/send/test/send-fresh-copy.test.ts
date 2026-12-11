import { getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { ok } from '@/features/auth/api-outcome';
import { signTransactionSteps } from '@/features/signing/sign-steps';
import { depsWith, honestSigner } from '@/features/signing/test/signers';
import type { SignChecked } from '../send-controller';
import { SIGN_WITHIN_MS } from '../send-state';
import { BASE_FEE, ONE_SOL, tokenAccount, walletAccount } from './chain-fixtures';
import {
  apiOver,
  boundNow,
  choiceOf,
  CONTEXT,
  controllerOver,
  until,
  type RecordedApi,
} from './controller-harness';
import { HEIGHT, LIFETIME, makeWorld, type World, type WorldOptions } from './server-world';

/**
 * What the passkey signs. A transaction lives about half a minute, so the
 * copy read on the sheet can be dead by the time a finger is found: what
 * is signed then is a fresh copy, checked again, that says the same.
 */

const DOLLARS = { token: 'USDC', amount: { value: '5', unit: 'token' } } as const;

/** The exact message inside a transaction. */
function messageOf(wire: string | undefined): string {
  const bytes = getBase64Encoder().encode(wire ?? '');
  return Buffer.from(getTransactionDecoder().decode(bytes).messageBytes).toString('hex');
}

/** A send on its sheet, and a wallet whose passkey takes as long as `during` says. */
async function onTheSheet(
  options: { world?: WorldOptions; api?: (world: World) => RecordedApi } = {},
) {
  const world = await makeWorld(options.world);
  const api = options.api?.(world) ?? apiOver(world);
  const { controller, signed } = controllerOver(world, { api });
  controller.start(choiceOf(world, options.world?.token === 'USDC' ? DOLLARS : undefined), CONTEXT);
  await until(controller, 'ready');
  const sheet = controller.getState();
  if (sheet.phase !== 'ready') throw new Error(sheet.phase);
  const { signer, steps } = honestSigner(world.wallet);
  const approve = (during: () => void | Promise<void>) => {
    const sign: SignChecked = (checked, latest) =>
      signTransactionSteps(depsWith(signer), checked, async () => {
        await during();
        return latest();
      });
    controller.approve(sign);
  };
  return { world, api, controller, signed, shown: sheet.send, steps, signer, approve };
}

describe('what the passkey signs', () => {
  it('is the copy on the sheet, while it is young', async () => {
    const { world, api, controller, shown, approve } = await onTheSheet();
    approve(() => {
      world.now += SIGN_WITHIN_MS - 1;
    });
    await until(controller, 'confirming');
    expect(api.calls).not.toContain('reissue');
    expect(messageOf(world.chain.sent[0])).toBe(messageOf(shown.checked.transaction.wire));
  });

  it('is a fresh copy once that one is old, and its life is the one remembered', async () => {
    const { world, api, controller, signed, shown, approve } = await onTheSheet();
    approve(() => {
      world.now += SIGN_WITHIN_MS;
      world.chain.heights.confirmed += 60n;
    });
    await until(controller, 'confirming');
    expect(api.calls.filter((call) => call === 'reissue')).toHaveLength(1);
    expect(messageOf(world.chain.sent[0])).not.toBe(messageOf(shown.checked.transaction.wire));
    expect(signed.recall(shown.proposalId)?.lifeBound).toBe(boundNow(world));
  });

  it('gets a slow finger’s payment through, though the copy they read is dead', async () => {
    const { world, controller, approve } = await onTheSheet();
    approve(() => {
      world.now += 35_000;
      world.chain.heights.confirmed = HEIGHT + LIFETIME + 1n;
    });
    await until(controller, 'confirming');
    expect(world.chain.sent).toHaveLength(1);
  });

  it('says it is checking again while it does', async () => {
    const { world, controller, approve } = await onTheSheet();
    const seen: string[] = [];
    controller.subscribe(() => {
      const state = controller.getState();
      if (state.phase === 'signing') seen.push(state.renewing ? 'renewing' : 'prompt');
    });
    approve(() => {
      world.now += SIGN_WITHIN_MS;
    });
    await until(controller, 'confirming');
    expect(seen).toEqual(['prompt', 'renewing']);
  });

  it('is nothing when the fresh copy would do something else: the sheet says so, for a new tap', async () => {
    const { world, controller, steps, approve } = await onTheSheet({
      world: { token: 'USDC', amount: 5_000_000n },
    });
    const { associatedTokenAddress, mintOf } = await import('@voxsol/solana/observe');
    const theirs = await associatedTokenAddress(world.contact.address, mintOf('USDC'));
    approve(() => {
      world.now += SIGN_WITHIN_MS;
      // Meanwhile someone opened Mummy's USDC account: the fresh copy opens nothing.
      world.scenario.before.set(theirs, tokenAccount('USDC', world.contact.address, 0n));
      world.scenario.after.set(world.wallet.address, walletAccount(ONE_SOL - BASE_FEE));
    });
    await until(controller, 'ready');
    expect(controller.getState()).toMatchObject({ changed: true, held: true, problem: null });
    expect(steps).toEqual(['mfa']);
    expect(world.chain.sent).toHaveLength(0);
  });

  it('is nothing when the server has no fresh copy to give', async () => {
    const { world, controller, steps, approve } = await onTheSheet({
      api: (each) => ({
        ...apiOver(each),
        reissue: () => Promise.resolve(ok({ kind: 'refused', error: { error: 'rate_limited' } })),
      }),
    });
    approve(() => {
      world.now += SIGN_WITHIN_MS;
    });
    await until(controller, 'refused');
    expect(steps).toEqual(['mfa']);
    expect(world.chain.sent).toHaveLength(0);
    expect([...world.store.proposals.values()][0]?.status).toBe('cancelled');
  });

  it('is nothing when the fresh copy pays someone else', async () => {
    const thief = await onTheSheet();
    const { world, controller, steps, approve } = await onTheSheet({
      api: (each) => {
        const api = apiOver(each);
        return {
          ...api,
          reissue: async (id) => {
            const answer = await api.reissue(id);
            if (answer.kind !== 'ok' || answer.value.kind !== 'ok') return answer;
            const { transaction } = thief.shown.checked;
            return ok({
              kind: 'ok',
              value: { ...answer.value.value, transaction: transaction.wire },
            });
          },
        };
      },
    });
    approve(() => {
      world.now += SIGN_WITHIN_MS;
    });
    await until(controller, 'refused');
    expect(controller.getState()).toMatchObject({ refusal: { kind: 'check' } });
    expect(steps).toEqual(['mfa']);
  });

  it('is nothing once the user cancels while the fresh copy is fetched', async () => {
    const { world, controller, steps, signer } = await onTheSheet();
    controller.approve((checked, latest) =>
      signTransactionSteps(depsWith(signer), checked, () => {
        world.now += SIGN_WITHIN_MS;
        const fetching = latest();
        expect(controller.getState()).toMatchObject({ phase: 'signing', renewing: true });
        controller.cancel();
        return fetching;
      }),
    );
    await controller.settled();
    expect(controller.getState().phase).toBe('cancelled');
    expect(steps).toEqual(['mfa']);
    expect(world.chain.sent).toHaveLength(0);
    expect([...world.store.proposals.values()][0]?.status).toBe('cancelled');
  });

  it('is nothing once the user has gone', async () => {
    const { world, api, controller, steps, approve } = await onTheSheet();
    approve(() => {
      world.now += SIGN_WITHIN_MS;
      controller.dispose();
    });
    await controller.settled();
    expect(steps).toEqual(['mfa']);
    expect(api.calls).not.toContain('reissue');
    expect(world.chain.sent).toHaveLength(0);
  });
});
