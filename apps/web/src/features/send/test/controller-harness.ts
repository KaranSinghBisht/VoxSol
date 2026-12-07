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
import type { SendPhase } from '../send-state';
import type { World } from './server-world';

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

/** A controller over the world, with the browser's own check on the world's scripted RPC. */
export function controllerOver(world: World, api: SendApi = apiOver(world)) {
  const time = manualTime(world);
  const onFinalized = vi.fn();
  const controller = createSendController({
    wallet: world.wallet.address,
    bookChange: world.store.book.change,
    language: 'en',
    api,
    check: (wire, approval) =>
      checkTransaction(wire, approval, {
        loadLookupTables: () => Promise.resolve({}),
        rpc: world.chain.rpc,
      }),
    now: time.now,
    schedule: time.schedule,
    onFinalized,
  });
  return { controller, time, onFinalized };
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
