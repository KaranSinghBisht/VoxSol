import { checkTransaction } from '@voxsol/solana/verify';
import { onTestFailed, vi } from 'vitest';
import { ok, type ApiOutcome } from '@/features/auth/api-outcome';
import type { SignatureSeen } from '@/features/chain/browser-chain';
import { signTransactionSteps } from '@/features/signing/sign-steps';
import { depsWith, honestSigner } from '@/features/signing/test/signers';
import type { SendChoice } from '../approval';
import {
  OpenSendsResponse,
  PlanRequest,
  PlanResponse,
  ReissueResponse,
  SendStatusResponse,
  SubmitRequest,
} from '../contract';
import { cancelSend } from '../server/cancel';
import { listOpenSends } from '../server/open-sends';
import { planSend } from '../server/plan';
import { reissueSend } from '../server/reissue';
import type { SendResult } from '../server/result';
import { sendStatus } from '../server/status';
import { submitSend } from '../server/submit';
import type { SendAnswer, SendApi } from '../send-api';
import { createSendController, type SendController, type SignChecked } from '../send-controller';
import type { AfterSignatureChain } from '../send-follow-view';
import { RUN_AT_ONCE, type SendLock } from '../send-lock';
import { LIFE_LAG_BLOCKS, type SendPhase } from '../send-state';
import type { StartContext } from '../send-steps';
import { pageSignedMemory, type SignedMemory } from '../signed-memory';
import { LIFETIME, type World } from './server-world';

/**
 * Drives the send controller with no clock of its own: timers are the
 * test's (manualTime), and every promise the controller starts is tracked
 * by it (send-flow.ts), so a test waits on those actual promises, never on
 * a number of turns or on real time.
 */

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
    list: async () => {
      calls.push('list');
      return overWire(await listOpenSends(user(), world.deps), OpenSendsResponse);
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
  return (checked, latest) => signTransactionSteps(depsWith(signer), checked, latest);
}

/** What a send starts with in these tests: the world's book at change 3, an English page. */
export const CONTEXT: StartContext = { bookChange: 3, language: 'en' };

/** PublicNode's endpoint: the browser's RPC in these tests, unless a test says otherwise. */
export const PUBLICNODE = 'https://solana-rpc.publicnode.com/';

/** Its history window (endpoints.ts). */
export const WINDOW = 10_000n;

/** How the browser's own reads behave; a test changes these between steps. */
export interface BrowserReads {
  /** The endpoint every read comes from. */
  source: string;
  /** Where the status answer comes from, when another node than the finalized point's. */
  statusSource: string | null;
  /** The endpoint's history window, or null for none stated. */
  window: bigint | null;
  /** Slots the status answer's context is behind the finalized point's. */
  statusBehind: bigint;
  statusFails: boolean;
  pointFails: boolean;
}

export function honestReads(): BrowserReads {
  const reads = { source: PUBLICNODE, statusSource: null, window: WINDOW, statusBehind: 0n };
  return { ...reads, statusFails: false, pointFails: false };
}

/** A slot for a block height: anything that rises with it will do here. */
const slotAt = (height: bigint) => height + 400_000_000n;

function seenOf(world: World, signature: string): SignatureSeen {
  const seen = world.chain.landed.get(signature);
  if (seen === undefined) return { state: 'not_found' };
  return seen.state === 'finalized' ? { state: 'finalized', failed: seen.failed } : seen;
}

/**
 * The browser's own reads after a signature, over the same chain the
 * world's server uses: what has landed, and the finalized point.
 */
export function browserChainOver(world: World, reads = honestReads()): AfterSignatureChain {
  const unreachable = { ok: false, failure: 'unreachable' } as const;
  return {
    getSignatureStatus: (signature) => {
      if (reads.statusFails) return Promise.resolve(unreachable);
      const contextSlot = slotAt(world.chain.heights.finalized) - reads.statusBehind;
      const source = reads.statusSource ?? reads.source;
      const value = { value: seenOf(world, signature), contextSlot, source };
      return Promise.resolve({ ok: true, value });
    },
    getFinalizedPoint: () => {
      if (reads.pointFails) return Promise.resolve(unreachable);
      const height = world.chain.heights.finalized;
      const value = { value: { height }, contextSlot: slotAt(height), source: reads.source };
      return Promise.resolve({ ok: true, value });
    },
    historyWindow: (source) => (source === reads.source ? reads.window : null),
  };
}

/** The life bound a transaction checked now gets: what this browser's RPC sees, plus the lag. */
export function boundNow(world: World): bigint {
  return world.chain.heights.confirmed + LIFETIME + LIFE_LAG_BLOCKS;
}

export interface ControllerOptions {
  readonly api?: SendApi;
  readonly reads?: BrowserReads;
  /** Shared between controllers to stand for local storage across a reload or a second tab. */
  readonly signed?: SignedMemory;
  /** The tabs' lock; by default none, as in a browser without the Web Locks API. */
  readonly lock?: SendLock;
}

/**
 * A controller over the world, with the browser's own check and reads on
 * the world's chain. If the test fails while anything is still in flight
 * (a hang the test timeout ended), the failure names it.
 */
export function controllerOver(world: World, options: ControllerOptions | SendApi = {}) {
  const {
    api = apiOver(world),
    reads = honestReads(),
    signed = pageSignedMemory(),
    lock = RUN_AT_ONCE,
  } = 'plan' in options ? { api: options } : options;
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
    chain: browserChainOver(world, reads),
    now: time.now,
    schedule: time.schedule,
    onFinalized,
    signed,
    lock,
  });
  onTestFailed(() => {
    const pending = controller.inFlight();
    if (pending.length > 0) throw new Error(`still in flight: ${pending.join(', ')}`);
  });
  return { controller, time, onFinalized, reads, signed };
}

/** The signature of the send the controller is following. */
export function followed(controller: SendController): string {
  const state = controller.getState();
  if (state.phase !== 'confirming' && state.phase !== 'unconfirmed') {
    throw new Error(`not following: ${state.phase}`);
  }
  return state.follow.signature;
}

/** Lands the followed send on the chain, finalized, with or without an error. */
export function land(world: World, controller: SendController, failed = false): void {
  world.chain.landed.set(followed(controller), { state: 'finalized', slot: 9n, failed });
}

/**
 * Waits for everything the controller has in flight (route calls, checks,
 * signatures, chain reads), and whatever those start, to settle; then the
 * controller must be in `phase`. Timers wait for the test to move the clock.
 * `except` leaves out a step the test holds back on purpose, such as a
 * 'submit' whose answer never comes.
 */
export async function until(
  controller: SendController,
  phase: SendPhase,
  except?: string,
): Promise<void> {
  await controller.settled(except);
  const now = controller.getState().phase;
  if (now !== phase) {
    throw new Error(`stuck in ${now}, expected ${phase}: nothing is in flight and no timer ran`);
  }
}

/** Moves the clock by `ms`, then lets everything that started settle (but `except`). */
export async function advance(
  time: ReturnType<typeof manualTime>,
  controller: SendController,
  ms: number,
  except?: string,
): Promise<void> {
  time.advance(ms);
  await controller.settled(except);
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
