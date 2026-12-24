import { ok } from '@/features/auth/api-outcome';
import { checkTransaction, confirmSignedTransaction } from '@voxsol/solana/verify';
import type { Signed } from '@/features/signing/sign-steps';
import { RUN_AT_ONCE } from '@/features/send/send-lock';
import { slotAt } from '@/features/send/test/server-world';
import type { SwapAnswer, SwapApi } from '../swap-api';
import { createSwapController, type SwapController } from '../swap-controller';
import type { SwapControllerDeps } from '../swap-flow';
import { pageSwapMemory, type SwapMemory } from '../swap-memory';
import type { SignChecked } from '../swap-steps';
import type { SwapResult } from '../server/result';
import { listOpenSwaps, cancelSwap as cancelStep } from '../server/open-swaps';
import { planSwap } from '../server/plan';
import { requoteSwap } from '../server/requote';
import { swapStatus } from '../server/status';
import { submitSwap } from '../server/submit';
import { signedBy, transactionAnswer, type SwapWorld } from './swap-world';
import { PlanRequest } from '../contract';

/**
 * The browser's side of a swap against the server steps themselves, with
 * Jupiter and the chain faked (swap-world.ts): the API calls the steps, the
 * check runs on the world's scripted RPC as this browser's own, and the
 * follow reads the world's chain. Timers are held until a test runs them.
 */

function toAnswer<T>(result: SwapResult<T>) {
  const answer: SwapAnswer<T> = result.ok
    ? { kind: 'ok', value: result.value }
    : { kind: 'refused', error: result.body };
  return ok(answer);
}

export function worldApi(world: SwapWorld): SwapApi & { submits: number } {
  const api = {
    submits: 0,
    plan: async (request: Parameters<SwapApi['plan']>[0]) =>
      toAnswer(await planSwap(world.user, PlanRequest.parse(request), world.deps)),
    list: async () => toAnswer(await listOpenSwaps(world.user, world.deps)),
    requote: async (id: string) => toAnswer(await requoteSwap(world.user, id, world.deps)),
    submit: async (id: string, transaction: string, minOutputAmount: string) => {
      api.submits += 1;
      return toAnswer(
        await submitSwap(world.user, id, { transaction, minOutputAmount }, world.deps),
      );
    },
    status: async (id: string) => toAnswer(await swapStatus(world.user, id, world.deps)),
    cancel: async (id: string) => toAnswer(await cancelStep(world.user, id, world.deps)),
  };
  return api as unknown as SwapApi & { submits: number };
}

export interface Timers {
  readonly pending: { task: () => void; ms: number; cancelled: boolean }[];
  runAll: () => void;
}

export function heldTimers(): Timers {
  const timers: Timers = {
    pending: [],
    runAll: () => {
      const due = timers.pending.splice(0);
      for (const each of due) if (!each.cancelled) each.task();
    },
  };
  return timers;
}

export interface Browser {
  readonly controller: SwapController;
  readonly api: SwapApi & { submits: number };
  readonly timers: Timers;
  readonly memory: SwapMemory;
  /** The signer as the passkey would answer: the wallet's signature, checked as useSigner does. */
  readonly sign: SignChecked;
  signs: number;
}

/** The browser's own check, on the world's scripted RPC. */
export function checkOver(world: SwapWorld): SwapControllerDeps['check'] {
  return (wire, approval) =>
    checkTransaction(wire, approval, {
      rpc: world.chain.observation,
      loadLookupTables: () => Promise.resolve({}),
    });
}

export function browserFor(world: SwapWorld, overrides: Partial<SwapControllerDeps> = {}): Browser {
  const timers = heldTimers();
  const memory = overrides.memory ?? pageSwapMemory();
  const api = worldApi(world);
  const chain = world.chain;
  const browser: Browser = {
    api,
    timers,
    memory,
    signs: 0,
    sign: async (_shown, latest): Promise<Signed<string>> => {
      const checked = await latest();
      if (checked === null) return { ok: false, failure: 'withheld' };
      browser.signs += 1;
      const wire = await signedBy(world, checked.transaction.wire);
      const confirmed = await confirmSignedTransaction(checked, wire);
      return confirmed.ok
        ? { ok: true, value: wire, timing: { mfaMs: 0, signMs: 0 } }
        : { ok: false, failure: 'changed_after_signing' };
    },
    controller: undefined as unknown as SwapController,
  };
  const deps: SwapControllerDeps = {
    wallet: world.wallet.address,
    check: checkOver(world),
    lifeBound: () => Promise.resolve(chain.base.heights.confirmed + 150n + 75n),
    simulationSlot: () => null,
    readOracle: () => Promise.resolve({ ok: false, failure: 'unreachable' }),
    now: () => world.now,
    api,
    chain: {
      getSignatureStatus: async (signature) => {
        const seen = await chain.signatureStatus(signature);
        const contextSlot =
          seen.state === 'not_found' ? seen.contextSlot : slotAt(chain.base.heights.finalized);
        const value =
          seen.state === 'finalized'
            ? { state: 'finalized' as const, failed: seen.failed }
            : { state: seen.state };
        return { ok: true, value: { value, contextSlot, source: 'test' } };
      },
      getFinalizedPoint: async () => {
        const point = await chain.finalizedPoint();
        return {
          ok: true,
          value: { value: { height: point.height }, contextSlot: point.slot, source: 'test' },
        };
      },
      historyWindow: () => 10_000n,
      addressHistoryWindow: () => null,
      // Pages of 50, newest first, after `before`, as getSignaturesForAddress pages.
      walletSignatures: (_wallet, _minContextSlot, before = null) => {
        const start =
          before === null ? 0 : chain.listing.findIndex((e) => e.signature === before) + 1;
        const page = chain.listing.slice(start, start + 50);
        return Promise.resolve({ ok: true, value: { value: page, source: 'test' } });
      },
      finalizedTransaction: (signature) => {
        try {
          const value = transactionAnswer(chain, signature);
          return Promise.resolve({ ok: true, value: { value, source: 'test' } });
        } catch {
          // As callRpcFrom answers a result its schema refuses.
          return Promise.resolve({ ok: false, failure: 'malformed' });
        }
      },
    },
    schedule: (task, ms) => {
      const entry = { task, ms, cancelled: false };
      timers.pending.push(entry);
      return () => {
        entry.cancelled = true;
      };
    },
    onFinalized: () => undefined,
    memory,
    lock: RUN_AT_ONCE,
    ...overrides,
  };
  Object.assign(browser, { controller: createSwapController(deps) });
  return browser;
}
