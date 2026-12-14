import { getBase64Encoder, type Blockhash } from '@solana/kit';
import { confirmSignedTransaction, type CheckedTransaction } from '@voxsol/solana/verify';
import { expect, it } from 'vitest';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import { choiceOf, CONTEXT, controllerOver, until } from '@/features/send/test/controller-harness';
import { makeWorld } from '@/features/send/test/server-world';
import { browserFor } from '@/features/swap/test/browser-harness';
import { swapWire } from '@/features/swap/test/swap-fixtures';
import { makeSwapWorld } from '@/features/swap/test/swap-world';
import { signTransactionSteps, type LatestCopy } from '../sign-steps';
import { depsWith, honestSigner, type Wallet } from './signers';

function captureHandoff(world: { wallet: Wallet; now: number }, elapsed: number) {
  const { signer } = honestSigner(world.wallet);
  const copies: CheckedTransaction[] = [];
  const sign = (shown: CheckedTransaction, latest: LatestCopy) =>
    signTransactionSteps(depsWith(signer), shown, async () => {
      world.now += elapsed;
      const handed = await latest();
      if (handed !== null) copies.push(handed);
      return handed;
    });
  async function verifyPosted(wire: string | undefined) {
    const [copy] = copies;
    expect(copies).toHaveLength(1);
    if (!copy || !wire) throw new Error('missing checked or posted copy');
    const unsigned = Uint8Array.from(getBase64Encoder().encode(copy.transaction.wire));
    expect(signer.promptMfa).toHaveBeenCalledTimes(1);
    expect(signer.signTransaction).toHaveBeenCalledTimes(1);
    expect(signer.signTransaction).toHaveBeenCalledWith(unsigned);
    expect(await confirmSignedTransaction(copy, wire)).toEqual({ ok: true, value: null });
    return copy;
  }
  return { sign, verifyPosted };
}

it.each([9_999, 10_000])('hands the wallet the checked send bytes at %i ms', async (elapsed) => {
  const world = await makeWorld();
  const { controller } = controllerOver(world);
  controller.start(choiceOf(world), CONTEXT);
  await until(controller, 'ready');
  const sheet = controller.getState();
  if (sheet.phase !== 'ready') throw new Error(sheet.phase);
  const { sign, verifyPosted } = captureHandoff(world, elapsed);
  controller.approve(sign);
  await until(controller, 'confirming');
  expect(world.chain.sent).toHaveLength(1);
  const copy = await verifyPosted(world.chain.sent[0]);
  expect(copy === sheet.send.checked).toBe(elapsed < 10_000);
  expect(copy.transaction.wire === sheet.send.checked.transaction.wire).toBe(elapsed < 10_000);
});

it.each([9_999, 10_000])('hands the wallet the checked swap bytes at %i ms', async (elapsed) => {
  const world = await makeSwapWorld();
  const { controller } = browserFor(world);
  controller.start({ from: 'USDC', to: 'USDT', amount: { value: '10', unit: 'token' } }, 'en');
  await controller.settled();
  const sheet = controller.getState();
  if (sheet.phase !== 'ready') throw new Error(sheet.phase);
  const [initial] = world.jupiter.orders;
  if (!initial) throw new Error('missing order');
  const blockhash = bytesAddress(21) as string as Blockhash;
  const freshWire = await swapWire({ ...world.shape, blockhash });
  world.jupiter.orders = [{ ...initial, wire: freshWire }];
  const { sign, verifyPosted } = captureHandoff(world, elapsed);
  controller.approve(sign);
  await controller.settled();
  expect(world.jupiter.executed).toHaveLength(1);
  const copy = await verifyPosted(world.jupiter.executed[0]?.signedTransaction);
  expect(copy === sheet.swap.checked).toBe(elapsed < 10_000);
  expect(copy.transaction.wire).toBe(elapsed < 10_000 ? initial.wire : freshWire);
});
