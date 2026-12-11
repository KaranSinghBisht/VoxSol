import { describe, expect, it, vi } from 'vitest';
import type { SignChecked } from '../send-controller';
import { browserSendLock, RUN_AT_ONCE, type SendLock } from '../send-lock';
import { pageSignedMemory, type SignedMemory } from '../signed-memory';
import {
  apiOver,
  choiceOf,
  CONTEXT,
  controllerOver,
  until,
  walletSigner,
} from './controller-harness';
import { makeWorld, type World } from './server-world';

/** An exclusive lock by name, as the Web Locks API gives one: each holder waits for the last. */
function memoryLock(): SendLock {
  const tails = new Map<string, Promise<void>>();
  return (name, work) => {
    const run = (tails.get(name) ?? Promise.resolve()).then(work);
    tails.set(
      name,
      run.catch(() => undefined),
    );
    return run;
  };
}

/**
 * Local storage as another tab sees it: this tab's write lands a moment
 * later, as a browser syncs storage between tabs.
 */
function laggingView(shared: SignedMemory): SignedMemory {
  return {
    ...shared,
    remember: (proposalId, record) => {
      queueMicrotask(() => {
        shared.remember(proposalId, record);
      });
    },
  };
}

/**
 * Two signers that sign at once but hand their signatures back together,
 * once both have signed: the moment two tabs' passkeys finish alike.
 */
function heldSigners(world: World): [SignChecked, SignChecked] {
  let letGo = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  let signedSoFar = 0;
  const held: SignChecked = async (checked, latest) => {
    const signed = await walletSigner(world)(checked, latest);
    signedSoFar += 1;
    if (signedSoFar === 2) letGo();
    await gate;
    return signed;
  };
  return [held, held];
}

/** Two tabs on one proposal's sheet, both approving; their signatures come back in the same moment. */
async function twoTabsSigning(world: World, lock: SendLock) {
  const shared = pageSignedMemory();
  const [apiA, apiB] = [apiOver(world), apiOver(world)];
  const a = controllerOver(world, { api: apiA, signed: laggingView(shared), lock }).controller;
  a.start(choiceOf(world), CONTEXT);
  await until(a, 'ready');
  const b = controllerOver(world, { api: apiB, signed: laggingView(shared), lock }).controller;
  b.resume();
  await until(b, 'waiting');
  b.review({ name: world.contact.name, address: world.contact.address }, 'en');
  await until(b, 'ready');
  const [signA, signB] = heldSigners(world);
  a.approve(signA);
  b.approve(signB);
  await Promise.all([until(a, 'confirming'), until(b, 'confirming')]);
  const posts = [...apiA.calls, ...apiB.calls].filter((call) => call === 'submit');
  return { posts: posts.length, a, b };
}

describe('two tabs that signed the same proposal', () => {
  it('post only once while they take turns on the proposal’s lock', async () => {
    const world = await makeWorld();
    const { posts, a, b } = await twoTabsSigning(world, memoryLock());
    expect(posts).toBe(1);
    const followed = [a, b].map((tab) => {
      const state = tab.getState();
      return state.phase === 'confirming' ? state.follow.signature : null;
    });
    expect(followed[0]).toBe(followed[1]);
  });

  it('can both post without the lock, as before it (the honest server still sends one)', async () => {
    const world = await makeWorld();
    const { posts } = await twoTabsSigning(world, RUN_AT_ONCE);
    expect(posts).toBe(2);
    expect(world.chain.sent).toHaveLength(1);
  });
});

describe('a lock the browser refuses', () => {
  it('runs the send without it, once, as where the API is missing', async () => {
    const refusing = {
      request: vi.fn(() => Promise.reject(new DOMException('denied', 'SecurityError'))),
    };
    const work = vi.fn(() => Promise.resolve());
    await browserSendLock(refusing)('voxsol.send.x', work);
    expect(work).toHaveBeenCalledOnce();
  });

  it('never runs the send twice when the send itself fails under the lock', async () => {
    const request = (_name: string, callback: () => Promise<void>) => callback();
    const work = vi.fn(() => Promise.reject(new Error('post failed')));
    await expect(browserSendLock({ request })('voxsol.send.x', work)).rejects.toThrow(
      'post failed',
    );
    expect(work).toHaveBeenCalledOnce();
  });

  it('gets a signed send past "signing" to confirming', async () => {
    const world = await makeWorld();
    const refusing = { request: () => Promise.reject(new DOMException('denied', 'SecurityError')) };
    const api = apiOver(world);
    const { controller } = controllerOver(world, { api, lock: browserSendLock(refusing) });
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    expect(api.calls.filter((call) => call === 'submit')).toHaveLength(1);
  });
});

describe('the browser’s lock', () => {
  it('takes the Web Locks API’s exclusive lock by name, and runs at once without it', async () => {
    const request = vi.fn((_name: string, callback: () => Promise<void>) => callback());
    const work = vi.fn(() => Promise.resolve());
    await browserSendLock({ request })('voxsol.send.x', work);
    expect(request).toHaveBeenCalledWith('voxsol.send.x', expect.any(Function));
    expect(work).toHaveBeenCalledOnce();
    const alone = vi.fn(() => Promise.resolve());
    await browserSendLock(undefined)('voxsol.send.x', alone);
    expect(alone).toHaveBeenCalledOnce();
  });
});
