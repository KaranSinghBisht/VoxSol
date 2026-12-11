import { describe, expect, it, vi } from 'vitest';
import { ok, type ApiOutcome } from '@/features/auth/api-outcome';
import type { OpenSend, SendStatusResponse } from '../contract';
import { outcomeKey } from '../outcome-words';
import type { SendAnswer } from '../send-api';
import type { SignChecked } from '../send-controller';
import type { SendState } from '../send-state';
import { pageSignedMemory, type SignedMemory } from '../signed-memory';
import {
  apiOver,
  boundNow,
  choiceOf,
  CONTEXT,
  controllerOver,
  followed,
  until,
  walletSigner,
  WINDOW,
  type RecordedApi,
} from './controller-harness';
import { makeWorld, type World } from './server-world';

/** A signature this test makes up, for "another tab" or "the server's word". */
const OTHER = '5'.repeat(88);

/** The routes, with a post that leaves the page and never arrives: the server still lists it pending. */
function lostPost(world: World): RecordedApi {
  const never = new Promise<ApiOutcome<SendAnswer<SendStatusResponse>>>(() => undefined);
  return { ...apiOver(world), submit: () => never };
}

/** Signs a planned send while its post is lost, then the page reloads. */
async function signedThenReload(world: World, signed: SignedMemory) {
  const first = controllerOver(world, { signed, api: lostPost(world) });
  first.controller.start(choiceOf(world), CONTEXT);
  await until(first.controller, 'ready');
  const ready = first.controller.getState();
  const bound = ready.phase === 'ready' ? ready.send.lifeBound : -1n;
  first.controller.approve(walletSigner(world));
  await until(first.controller, 'confirming', 'submit');
  const signature = followed(first.controller);
  first.controller.dispose();
  return { bound, signature, id: world.store.proposals.keys().next().value ?? '' };
}

describe('a reload while the post is on its way (P1)', () => {
  it('follows the signature it made, though the server says pending: no second approval', async () => {
    const world = await makeWorld();
    const signed = pageSignedMemory();
    const { signature } = await signedThenReload(world, signed);
    const api = apiOver(world);
    const { controller } = controllerOver(world, { signed, api });
    controller.resume();
    await until(controller, 'confirming');
    const state = controller.getState();
    if (state.phase !== 'confirming') throw new Error(state.phase);
    expect([
      state.follow.signature,
      state.target.ownSignature,
      state.target.pendingOnServer,
    ]).toEqual([signature, true, true]);
    controller.review({ name: world.contact.name, address: world.contact.address }, 'en');
    expect(controller.getState()).toBe(state);
    expect(api.calls).not.toContain('reissue');
  });

  it('offers Review again only after its own RPC proves the signature never landed', async () => {
    const world = await makeWorld();
    const signed = pageSignedMemory();
    const { bound } = await signedThenReload(world, signed);
    world.chain.heights.finalized = bound + 1n;
    const { controller } = controllerOver(world, { signed });
    controller.resume();
    await until(controller, 'failed');
    controller.reset();
    controller.resume();
    await until(controller, 'waiting');
    controller.review({ name: world.contact.name, address: world.contact.address }, 'en');
    await until(controller, 'ready');
  });

  it('ends in "couldn’t confirm" past the window, with Cancel as a fence and never a Review', async () => {
    const world = await makeWorld();
    const signed = pageSignedMemory();
    const { bound, id } = await signedThenReload(world, signed);
    world.chain.heights.finalized = bound + WINDOW + 1n;
    const { controller } = controllerOver(world, { signed });
    controller.resume();
    await until(controller, 'unconfirmed');
    controller.cancel();
    await until(controller, 'unconfirmed');
    const state = controller.getState();
    expect(state.phase === 'unconfirmed' && state.target.pendingOnServer).toBe(false);
    expect(world.store.proposals.get(id)?.status).toBe('cancelled');
    expect(signed.recall(id)?.verdict).toBeNull();
  });
});

describe('the live controller makes no second signature for a proposal', () => {
  async function twoTabsOnOneSheet(world: World) {
    const signed = pageSignedMemory();
    const first = controllerOver(world, { signed, api: lostPost(world) });
    first.controller.start(choiceOf(world), CONTEXT);
    await until(first.controller, 'ready');
    const api = apiOver(world);
    const second = controllerOver(world, { signed, api });
    second.controller.resume();
    await until(second.controller, 'waiting');
    second.controller.review({ name: world.contact.name, address: world.contact.address }, 'en');
    await until(second.controller, 'ready');
    return { signed, first: first.controller, second: second.controller, api };
  }

  it('on Approve, follows the signature another tab made instead of signing again', async () => {
    const world = await makeWorld();
    const { first, second } = await twoTabsOnOneSheet(world);
    first.approve(walletSigner(world));
    await until(first, 'confirming', 'submit');
    const sign = vi.fn(walletSigner(world));
    second.approve(sign);
    await until(second, 'confirming');
    expect(sign).not.toHaveBeenCalled();
    expect(followed(second)).toBe(followed(first));
  });

  it('blocks Approve and Review for a signature with a stored "final" or "landed" verdict, as for none', async () => {
    for (const verdict of ['final', 'landed_failed'] as const) {
      const world = await makeWorld();
      const { signed, second, api } = await twoTabsOnOneSheet(world);
      const id = world.store.proposals.keys().next().value ?? '';
      const ended = verdict === 'final' ? 'sent' : 'failed';
      const third = controllerOver(world, { signed, api }).controller;
      third.resume();
      await until(third, 'waiting');
      // Another tab's signature, and its verdict, reach this browser's memory after the list.
      signed.remember(id, { signature: OTHER, lifeBound: boundNow(world), verdict });
      const reissues = api.calls.filter((call) => call === 'reissue').length;
      third.review({ name: world.contact.name, address: world.contact.address }, 'en');
      await until(third, ended);
      expect(api.calls.filter((call) => call === 'reissue')).toHaveLength(reissues);
      const sign = vi.fn(walletSigner(world));
      second.approve(sign);
      await until(second, ended);
      expect(sign).not.toHaveBeenCalled();
    }
  });

  it('after signing, posts nothing when another tab signed meanwhile, and follows that one', async () => {
    const world = await makeWorld();
    const { signed, second, api } = await twoTabsOnOneSheet(world);
    const id = world.store.proposals.keys().next().value ?? '';
    const racing: SignChecked = async (checked, latest) => {
      signed.remember(id, { signature: OTHER, lifeBound: boundNow(world), verdict: null });
      return walletSigner(world)(checked, latest);
    };
    second.approve(racing);
    await until(second, 'confirming');
    expect(followed(second)).toBe(OTHER);
    expect(api.calls).not.toContain('submit');
    expect(world.chain.sent).toHaveLength(0);
  });
});

/** The routes, with the open list naming `signature` for the submitted send. */
function namingSignature(world: World, signature: string): RecordedApi {
  const api = apiOver(world);
  const list: RecordedApi['list'] = async () => {
    const answer = await api.list();
    if (answer.kind !== 'ok' || answer.value.kind !== 'ok') return answer;
    const named = signature as OpenSend['signature'];
    const sends = answer.value.value.sends.map((send) => ({ ...send, signature: named }));
    return ok({ kind: 'ok', value: { sends } });
  };
  return { ...api, list };
}

/** A send this browser signed and posted, which the server claimed; then a reload. */
async function postedThenReload(world: World, signed: SignedMemory) {
  const first = controllerOver(world, { signed });
  first.controller.start(choiceOf(world), CONTEXT);
  await until(first.controller, 'ready');
  const ready = first.controller.getState();
  const bound = ready.phase === 'ready' ? ready.send.lifeBound : -1n;
  first.controller.approve(walletSigner(world));
  await until(first.controller, 'confirming');
  const signature = followed(first.controller);
  first.controller.dispose();
  return { bound, signature, id: world.store.proposals.keys().next().value ?? '' };
}

describe('signatures only the server names', () => {
  it('follows its own landed signature when the server names another: sent, not "nothing left"', async () => {
    const world = await makeWorld();
    const signed = pageSignedMemory();
    const { bound, signature } = await postedThenReload(world, signed);
    world.chain.landed.set(signature, { state: 'finalized', slot: 9n, failed: false });
    world.chain.heights.finalized = bound + 1n;
    const { controller } = controllerOver(world, { signed, api: namingSignature(world, OTHER) });
    controller.resume();
    await until(controller, 'sent');
    const state = controller.getState();
    expect(state.phase === 'sent' && [state.signature, state.target.ownSignature]).toEqual([
      signature,
      true,
    ]);
  });

  it('never takes the server’s other signature as one proven unlanded here', async () => {
    const world = await makeWorld();
    const signed = pageSignedMemory();
    const { bound, signature, id } = await postedThenReload(world, signed);
    signed.remember(id, { signature, lifeBound: bound, verdict: 'never' });
    world.chain.landed.set(OTHER, { state: 'finalized', slot: 9n, failed: false });
    world.chain.heights.finalized = bound + 1n;
    const { controller } = controllerOver(world, { signed, api: namingSignature(world, OTHER) });
    controller.resume();
    await until(controller, 'sent');
    const state = controller.getState();
    expect(state.phase === 'sent' && outcomeKey(state)).toBe('sentServer');
  });

  it('remembers no verdict for a signature it didn’t make', async () => {
    const world = await makeWorld();
    // Signed on another device: this browser's memory holds nothing for it.
    const { signature, id } = await postedThenReload(world, pageSignedMemory());
    world.chain.landed.set(signature, { state: 'finalized', slot: 9n, failed: false });
    const signed = pageSignedMemory();
    const { controller } = controllerOver(world, { signed });
    controller.resume();
    await until(controller, 'sent');
    expect(signed.recall(id)).toBeNull();
  });
});

describe('the words for an outcome', () => {
  const target = (own: boolean) => ({
    proposalId: 'p',
    lifeBound: 1n,
    expiresAt: 0,
    send: null,
    ownSignature: own,
    pendingOnServer: false,
  });
  const follow = {
    signedWire: null,
    signature: OTHER,
    resubmits: 0,
    fenced: false,
    then: 'fail',
  } as const;

  it('says verified only for a signature this browser made', () => {
    const states: [SendState & { phase: 'sent' | 'failed' | 'unconfirmed' }, string][] = [
      [{ phase: 'sent', target: target(true), signature: OTHER }, 'sent'],
      [{ phase: 'sent', target: target(false), signature: OTHER }, 'sentServer'],
      [
        { phase: 'failed', target: target(true), failure: 'transaction_failed' },
        'failed.transaction_failed',
      ],
      [{ phase: 'failed', target: target(false), failure: 'transaction_failed' }, 'failedServer'],
      [{ phase: 'unconfirmed', target: target(true), follow }, 'unconfirmed'],
      [{ phase: 'unconfirmed', target: target(false), follow }, 'unconfirmedServer'],
    ];
    for (const [state, key] of states) expect(outcomeKey(state)).toBe(key);
  });
});
