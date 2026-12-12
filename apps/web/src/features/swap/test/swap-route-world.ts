import { randomUUID } from 'node:crypto';
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import type { Db, User } from '@voxsol/db';
import { checkTransaction } from '@voxsol/solana/verify';
import { screenAddresses } from '@/features/screening/screen';
import type { ListLoad } from '@/features/screening/sanctions-list';
import { bytesAddress, throwawayWallet, type Wallet } from '@/features/send/test/chain-fixtures';
import { PRICES } from '@/features/send/test/server-world';
import type { PricedSnapshot } from '@/features/send/server/deps';
import {
  get,
  newPrivyUserId,
  post,
  read,
  routeDeps,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import type { TestDatabase } from '@/server/test/support/test-database';
import { onboardedUser } from '@/server/test/support/test-wallet';
import type { SwapChoice } from '../approval';
import { PlanResponse, RequoteResponse, SwapStatusResponse } from '../contract';
import { PROMISED } from './swap-fixtures';
import { prepareSwap } from '../prepare-swap';
import {
  cancelRoute,
  listRoute,
  planRoute,
  requoteRoute,
  statusRoute,
  submitRoute,
} from '../server/swap-routes';
import { fakeJupiter, type FakeJupiter, type OrderShape } from './fake-jupiter';
import { swapScenario, swapWire, type SwapShape } from './swap-fixtures';
import { fakeSwapChain, signedBy, type FakeSwapChain } from './swap-world';

/**
 * The six swap routes end to end over the kit, the in-process database
 * (@voxsol/db/testing), Jupiter's real client over a fake transport and a
 * scripted chain: what a signed-in user's browser meets, with the real
 * handlers, store, audit chain and ledger. Nothing reaches a network.
 */

export interface SwapRouteWorld {
  readonly db: Db;
  readonly wallet: Wallet;
  readonly user: User;
  readonly token: string;
  readonly chain: FakeSwapChain;
  readonly jupiter: FakeJupiter;
  readonly shape: SwapShape;
  readonly logs: ReturnType<typeof routeDeps>;
  /** Addresses the sanctions list names; null for no list at all. */
  listed: Set<string> | null;
  prices: PricedSnapshot;
  /** Fresh quotes issued so far, each on its own blockhash. */
  quotes: number;
  /** Runs while a plan is under way (when it reads prices): another request's moment. */
  whilePlanning?: (() => Promise<void>) | undefined;
}

export interface SwapRouteOptions extends Omit<SwapShape, 'wallet'> {
  readonly walletSol?: bigint;
  readonly router?: OrderShape['router'];
}

function listOf(listed: Set<string> | null): ListLoad {
  if (listed === null) return { ok: false, reason: 'list_unavailable' };
  const list = {
    publishedOn: '2026-12-05',
    fetchedAt: Date.now() - 60 * 60 * 1000,
    recordCount: 1,
    digitalCurrencyAddressCount: listed.size,
    solanaAddresses: [...listed].sort(),
  };
  return { ok: true, list };
}

/** An onboarded user with a throwaway wallet, a chain scripted for one USDC-to-USDT swap. */
export async function swapRouteWorld(
  database: TestDatabase,
  privy: TestPrivy,
  options: SwapRouteOptions = {},
): Promise<SwapRouteWorld> {
  const wallet = await throwawayWallet();
  const shape: SwapShape = { ...options, wallet: wallet.address };
  const scenario = await swapScenario({ ...options, wallet: wallet.address });
  const wire = await swapWire(shape);
  const privyId = newPrivyUserId();
  const user = await onboardedUser(database.app, privyId, wallet.address);
  const world: SwapRouteWorld = {
    db: database.app,
    wallet,
    user,
    token: await privy.tokenFor(privyId),
    chain: fakeSwapChain(scenario),
    jupiter: fakeJupiter({ ...options, wallet: wallet.address, wire }),
    shape,
    logs: routeDeps(privy, database.app, {
      screen: (addresses) =>
        Promise.resolve(screenAddresses(listOf(world.listed), addresses, Date.now())),
    }),
    listed: new Set(),
    prices: PRICES,
    quotes: 0,
  };
  return world;
}

function routesOf(world: SwapRouteWorld) {
  const deps = {
    chain: () => world.chain,
    jupiter: () => world.jupiter.client,
    prices: async () => {
      await world.whilePlanning?.();
      return world.prices;
    },
  };
  return {
    plan: planRoute(deps),
    list: listRoute(deps),
    requote: requoteRoute(deps),
    submit: submitRoute(deps),
    status: statusRoute(deps),
    cancel: cancelRoute(deps),
  };
}

const context = (id: string) => ({ params: Promise.resolve({ id }) });

/** The world's requests, each answered as [status, body]; `token` null sends none. */
export function swapCallsOf(world: SwapRouteWorld, token: string | null = world.token) {
  const routes = routesOf(world);
  const { deps } = world.logs;
  const auth = token === null ? {} : { token };
  const answer = async (response: Promise<Response>) => {
    const [status, body] = await read(await response);
    return [status, body] as const;
  };
  return {
    plan: (body: unknown, key: string | null = randomUUID()) => {
      const headers: Record<string, string> = key === null ? {} : { 'idempotency-key': key };
      return answer(routes.plan(post('/api/swaps', body, { ...auth, headers }), deps));
    },
    list: () => answer(routes.list(get('/api/swaps', token ?? undefined), deps)),
    requote: (id: string) =>
      answer(routes.requote(post(`/api/swaps/${id}/transaction`, {}, auth), deps, context(id))),
    // A null minimum posts the body a tab from before that field would send.
    submit: (
      id: string,
      transaction: string,
      minOutputAmount: string | null = PROMISED.toString(),
    ) =>
      answer(
        routes.submit(
          post(
            `/api/swaps/${id}/submit`,
            minOutputAmount === null ? { transaction } : { transaction, minOutputAmount },
            auth,
          ),
          deps,
          context(id),
        ),
      ),
    status: (id: string) =>
      answer(routes.status(get(`/api/swaps/${id}`, token ?? undefined), deps, context(id))),
    cancel: (id: string) =>
      answer(routes.cancel(post(`/api/swaps/${id}/cancel`, {}, auth), deps, context(id))),
  };
}

export const CHOICE: SwapChoice = {
  from: 'USDC',
  to: 'USDT',
  amount: { value: '10', unit: 'token' },
};

/** A plan request for `value` USDC to USDT, or another choice. */
export function swapBody(world: SwapRouteWorld, choice: SwapChoice = CHOICE) {
  return {
    intent: { type: 'swap', from: choice.from, to: choice.to, amount: choice.amount },
    wallet: world.wallet.address,
    language: 'en',
  };
}

export async function plannedSwap(world: SwapRouteWorld) {
  const [status, body] = await swapCallsOf(world).plan(swapBody(world));
  if (status !== 201) throw new Error(`plan answered ${String(status)} ${JSON.stringify(body)}`);
  return PlanResponse.parse(body);
}

/** Makes the next /order answer a fresh transaction (its own blockhash), as Jupiter would. */
export async function nextQuote(world: SwapRouteWorld): Promise<void> {
  world.quotes += 1;
  const wire = await swapWire({
    ...world.shape,
    blockhash: bytesAddress(40 + world.quotes) as never,
  });
  const [first] = world.jupiter.orders;
  if (first === undefined) throw new Error('no order shape');
  world.jupiter.orders = [{ ...first, wire }];
}

/**
 * What the browser does before signing: its own check of what the server
 * issued, on its own RPC (here the same scripted chain), against an
 * approval from the user's choice; then the wallet's signature.
 */
export async function checkedAndSigned(world: SwapRouteWorld, plan: PlanResponse) {
  const prices = { usdPrices: plan.valuation.usdPrices, inrPerUsd: plan.valuation.inrPerUsd };
  const offer = {
    proposalId: plan.proposalId,
    expiresAt: Date.parse(plan.expiresAt),
    transaction: plan.transaction,
    facts: plan.facts,
    prices,
    language: 'en' as const,
  };
  const prepared = await prepareSwap(CHOICE, offer, {
    wallet: world.wallet.address,
    check: (wire, approval) =>
      checkTransaction(wire, approval, {
        loadLookupTables: () => Promise.resolve({}),
        rpc: world.chain.observation,
      }),
    lifeBound: () => Promise.resolve(world.chain.base.heights.confirmed + 225n),
    simulationSlot: () => null,
    readOracle: () => Promise.resolve({ ok: false, failure: 'unreachable' }),
    now: Date.now,
  });
  if (!prepared.ok) throw new Error(`the browser refused: ${JSON.stringify(prepared.refusal)}`);
  const signed = await signedBy(world, plan.transaction);
  return { prepared: prepared.swap, signed, signature: walletSignatureOf(world, signed) };
}

export function walletSignatureOf(world: SwapRouteWorld, signed: string): string {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(signed));
  const bytes = transaction.signatures[world.wallet.address];
  if (!bytes) throw new Error('unsigned');
  return getBase58Decoder().decode(bytes);
}

export const parseStatus = (body: unknown) => SwapStatusResponse.parse(body);
export const parseRequote = (body: unknown) => RequoteResponse.parse(body);

/** The user's audit chain: each entry's kind, proposal and data, in order. */
export function swapAuditOf(world: SwapRouteWorld) {
  return world.db<{ kind: string; proposal_id: string | null; data: Record<string, unknown> }[]>`
    select kind, proposal_id, data from voxsol.audit_log where user_id = ${world.user.id} order by seq
  `;
}

export async function storedSwapStatus(world: SwapRouteWorld, id: string) {
  const rows = await world.db<
    { status: string }[]
  >`select status from voxsol.proposals where id = ${id}`;
  return rows[0]?.status;
}

export async function proposalCount(world: SwapRouteWorld): Promise<number> {
  const rows = await world.db<{ n: number }[]>`
    select count(*)::int as n from voxsol.proposals where user_id = ${world.user.id}
  `;
  return rows[0]?.n ?? -1;
}
