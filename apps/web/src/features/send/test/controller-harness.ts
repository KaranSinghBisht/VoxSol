import { checkTransaction } from '@voxsol/solana/verify';
import { vi } from 'vitest';
import { ok, type ApiOutcome } from '@/features/auth/api-outcome';
import { signTransactionSteps } from '@/features/signing/sign-steps';
import { depsWith, honestSigner } from '@/features/signing/test/signers';
import type { SendChoice } from '../approval';
import {
  PlanRequest,
  PlanResponse,
  ReissueResponse,
  SendStatusResponse,
  SubmitRequest,
} from '../contract';
import { cancelSend } from '../server/cancel';
import { planSend } from '../server/plan';
import { reissueSend } from '../server/reissue';
import type { SendResult } from '../server/result';
import { sendStatus } from '../server/status';
import { submitSend } from '../server/submit';
import type { SendAnswer, SendApi } from '../send-api';
import { createSendController, type SignChecked } from '../send-controller';
import type { AfterSignatureChain } from '../send-follow-view';
import { LIFE_LAG_BLOCKS, type SendPhase } from '../send-state';
import type { StartContext } from '../send-steps';
import { LIFETIME, type World } from './server-world';

/** A clock and timers the test moves by hand; moving it moves the server's clock too. */
export function manualTime(world: World) {
  const tasks: { at: number; run: () => void; done: boolean }[] = [];
  return {
    now: () => world.now,
    schedule: (run: () => void, ms: number) => {
      const task = { at: world.now + ms, run, done: false };
      tasks.push(task);
      return () => {
        task.done = true;
      };
    },
    advance: (ms: number) => {
      world.now += ms;
      for (const task of tasks.filter((each) => !each.done && each.at <= world.now)) {
        task.done = true;
        task.run();
      }
    },
    pending: () => tasks.filter((each) => !each.done).length,
  };
}

/** A route's result as the browser reads it: through JSON and the contract's schema. */
function overWire<T>(
  result: SendResult<unknown>,
  schema: { parse: (body: unknown) => T },
): ApiOutcome<SendAnswer<T>> {
  if (!result.ok) return ok({ kind: 'refused', error: result.body });
  return ok({ kind: 'ok', value: schema.parse(JSON.parse(JSON.stringify(result.value))) });
}

export type RecordedApi = SendApi & { readonly calls: string[] };

/** The send routes, served by the real server steps over the test's world. */
export function apiOver(world: World): RecordedApi {
  const calls: string[] = [];
  const user = () => world.user;
  return {
    calls,
    plan: async (request) => {
      calls.push('plan');
      return overWire(await planSend(user(), PlanRequest.parse(request), world.deps), PlanResponse);
    },
    reissue: async (id) => {
      calls.push('reissue');
      return overWire(await reissueSend(user(), id, world.deps), ReissueResponse);
    },
    submit: async (id, transaction) => {
      calls.push('submit');
      const body = SubmitRequest.parse({ transaction });
      return overWire(await submitSend(user(), id, body, world.deps), SendStatusResponse);
    },
    status: async (id) => {
      calls.push('status');
      return overWire(await sendStatus(user(), id, world.deps), SendStatusResponse);
    },
    cancel: async (id) => {
      calls.push('cancel');
      return overWire(await cancelSend(user(), id, world.deps), SendStatusResponse);
    },
  };
}

/** What useSigner does, over the world's throwaway key: the passkey prompt, signing, confirming. */
export function walletSigner(world: World): SignChecked {
  const { signer } = honestSigner(world.wallet);
  return (checked) => signTransactionSteps(depsWith(signer), checked);
}

/** What a send starts with in these tests: the world's book at change 3, an English page. */
export const CONTEXT: StartContext = { bookChange: 3, language: 'en' };

/**
 * The browser's own reads after a signature, over the same chain the
 * world's server uses: what has landed, and the finalized height.
 */
export function browserChainOver(world: World): AfterSignatureChain {
  return {
    signatureStatus: (signature) => {
      const seen = world.chain.landed.get(signature);
      if (seen === undefined) return Promise.resolve({ ok: true, value: { state: 'not_found' } });
      const value =
        seen.state === 'finalized'
          ? ({ state: 'finalized', failed: seen.failed } as const)
          : ({ state: 'pending' } as const);
      return Promise.resolve({ ok: true, value });
    },
    finalizedHeight: () => Promise.resolve({ ok: true, value: world.chain.heights.finalized }),
  };
}

/** The life bound a transaction checked now gets: what this browser's RPC sees, plus the lag. */
export function boundNow(world: World): bigint {
  return world.chain.heights.confirmed + LIFETIME + LIFE_LAG_BLOCKS;
}

/** A controller over the world, with the browser's own check and reads on the world's chain. */
export function controllerOver(world: World, api: SendApi = apiOver(world)) {
  const time = manualTime(world);
  const onFinalized = vi.fn();
  const controller = createSendController({
    wallet: world.wallet.address,
    api,
    check: (wire, approval) =>
      checkTransaction(wire, approval, {
        loadLookupTables: () => Promise.resolve({}),
        rpc: world.chain.rpc,
      }),
    lifeBound: () => Promise.resolve(boundNow(world)),
    chain: browserChainOver(world),
    now: time.now,
    schedule: time.schedule,
    onFinalized,
  });
  return { controller, time, onFinalized };
}

/** The signature of the send the controller is following. */
export function followed(controller: ReturnType<typeof createSendController>): string {
  const state = controller.getState();
  if (state.phase !== 'confirming' && state.phase !== 'submitting') {
    throw new Error(`not following: ${state.phase}`);
  }
  return state.follow.signature;
}

/** Lands the followed send on the chain, finalized, with or without an error. */
export function land(
  world: World,
  controller: ReturnType<typeof createSendController>,
  failed = false,
): void {
  world.chain.landed.set(followed(controller), { state: 'finalized', slot: 9n, failed });
}

/** Lets every pending promise run, until the controller reaches `phase` (or gives up). */
export async function until(
  controller: ReturnType<typeof createSendController>,
  phase: SendPhase,
): Promise<void> {
  for (let turn = 0; turn < 500 && controller.getState().phase !== phase; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  if (controller.getState().phase !== phase) {
    throw new Error(`stuck in ${controller.getState().phase}, expected ${phase}`);
  }
}

/** The world's contact, as the verified book in the browser holds it. */
export function choiceOf(world: World, overrides: Partial<SendChoice> = {}): SendChoice {
  return {
    contact: { name: world.contact.name, address: world.contact.address },
    token: 'SOL',
    amount: { value: '0.05', unit: 'token' },
    ...overrides,
  };
}
