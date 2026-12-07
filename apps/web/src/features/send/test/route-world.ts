import { createHash, randomUUID } from 'node:crypto';
import {
  getBase58Decoder,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  type Address,
} from '@solana/kit';
import {
  applyContactChange,
  getAddressBook,
  verifiedContactChange,
  type Db,
  type User,
} from '@voxsol/db';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import { checkTransaction } from '@voxsol/solana/verify';
import { screenAddresses } from '@/features/screening/screen';
import type { ListLoad } from '@/features/screening/sanctions-list';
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
import type { SendChoice } from '../approval';
import { PlanResponse, ReissueResponse, SendStatusResponse } from '../contract';
import { prepareFromPlan } from '../prepare-send';
import type { PricedSnapshot } from '../server/deps';
import {
  cancelRoute,
  listRoute,
  planRoute,
  reissueRoute,
  statusRoute,
  submitRoute,
} from '../server/send-routes';
import { LIFE_LAG_BLOCKS } from '../send-state';
import {
  scriptedRpc,
  sendScenario,
  signWire,
  throwawayWallet,
  type ScenarioOptions,
  type Wallet,
} from './chain-fixtures';
import { fakeChain, LIFETIME, PRICES, type FakeChain } from './server-world';

/**
 * The six send routes end to end over the kit, the in-process database
 * (@voxsol/db/testing) and a scripted chain: what a signed-in user's
 * browser meets, with the real handlers, the real store and the real
 * audit chain and ledger. Nothing reaches a network.
 */

export interface RouteWorldOptions extends Partial<
  Omit<ScenarioOptions, 'wallet' | 'recipient' | 'token' | 'amount'>
> {
  readonly token?: TokenSymbol;
  readonly amount?: bigint;
}

export interface RouteWorld {
  readonly db: Db;
  readonly wallet: Wallet;
  readonly recipient: Address;
  readonly user: User;
  readonly token: string;
  readonly chain: FakeChain;
  readonly logs: ReturnType<typeof routeDeps>;
  /** Addresses the sanctions list names; null for no list at all. */
  listed: Set<string> | null;
  prices: PricedSnapshot | 'throws';
  /** Runs while a plan is under way (when it reads prices): another request's moment. */
  whilePlanning?: () => Promise<void>;
}

/** A list fetched an hour ago naming `listed`, or none. */
function listOf(listed: Set<string> | null): ListLoad {
  if (listed === null) return { ok: false, reason: 'list_unavailable' };
  return {
    ok: true,
    list: {
      publishedOn: '2026-12-05',
      fetchedAt: Date.now() - 60 * 60 * 1000,
      recordCount: 1,
      digitalCurrencyAddressCount: listed.size,
      solanaAddresses: [...listed].sort(),
    },
  };
}

let contacts = 0;

/** Adds a contact to the user's book as a stored signed change (the route verifies none here). */
export function addContact(db: Db, user: User, name: string, address: Address) {
  return changeBook(db, user, 'add', name, address);
}

/** Removes a contact from the user's book, as a stored signed change. */
export function removeContact(db: Db, user: User, name: string, address: Address) {
  return changeBook(db, user, 'remove', name, address);
}

async function changeBook(
  db: Db,
  user: User,
  action: 'add' | 'remove',
  name: string,
  address: Address,
) {
  contacts += 1;
  const book = await getAddressBook(db, user.id);
  const label = `${user.id}:${String(contacts)}`;
  const change = verifiedContactChange({
    changeNumber: (book.latest?.changeNumber ?? 0) + 1,
    action,
    name,
    address,
    bookHash: createHash('sha256').update(label).digest('hex'),
    signer: user.walletAddress ?? '',
    signature: getBase58Decoder().decode(createHash('sha512').update(label).digest()),
    signedAt: new Date(),
  });
  return applyContactChange(db, user.id, change);
}

/** A user onboarded with a throwaway wallet, "Mummy" in their book, and a chain scripted for one send. */
export async function routeWorld(
  database: TestDatabase,
  privy: TestPrivy,
  options: RouteWorldOptions = {},
): Promise<RouteWorld> {
  const wallet = await throwawayWallet();
  const recipient = (await throwawayWallet()).address;
  const token = options.token ?? 'SOL';
  const amount = options.amount ?? 50_000_000n;
  const scenario = await sendScenario({
    ...options,
    wallet: wallet.address,
    recipient,
    token,
    amount,
  });
  const privyId = newPrivyUserId();
  const user = await onboardedUser(database.app, privyId, wallet.address);
  await addContact(database.app, user, 'Mummy', recipient);
  const world: RouteWorld = {
    db: database.app,
    wallet,
    recipient,
    user,
    token: await privy.tokenFor(privyId),
    chain: fakeChain(scriptedRpc(scenario)),
    logs: routeDeps(privy, database.app, {
      screen: (addresses) =>
        Promise.resolve(screenAddresses(listOf(world.listed), addresses, Date.now())),
    }),
    listed: new Set(),
    prices: PRICES,
  };
  return world;
}

/** The routes over the world: its chain, its prices, no priority fee (the scripted chain charges none). */
function routesOf(world: RouteWorld) {
  const deps = {
    chain: () => world.chain,
    prices: async () => {
      await world.whilePlanning?.();
      if (world.prices === 'throws') throw new Error('jupiter down');
      return world.prices;
    },
    computeUnitPrice: 0n,
  };
  return {
    plan: planRoute(deps),
    list: listRoute(deps),
    reissue: reissueRoute(deps),
    submit: submitRoute(deps),
    status: statusRoute(deps),
    cancel: cancelRoute(deps),
  };
}

const context = (id: string) => ({ params: Promise.resolve({ id }) });

/** The world's requests, each answered as [status, body]. */
export function callsOf(world: RouteWorld, token = world.token) {
  const routes = routesOf(world);
  const { deps } = world.logs;
  const answer = async (response: Promise<Response>) => {
    const [status, body] = await read(await response);
    return [status, body] as const;
  };
  return {
    plan: (body: unknown, key: string | null = randomUUID()) => {
      const headers: Record<string, string> = key === null ? {} : { 'idempotency-key': key };
      return answer(routes.plan(post('/api/sends', body, { token, headers }), deps));
    },
    list: () => answer(routes.list(get('/api/sends', token), deps)),
    reissue: (id: string) =>
      answer(
        routes.reissue(post(`/api/sends/${id}/transaction`, {}, { token }), deps, context(id)),
      ),
    submit: (id: string, transaction: string) =>
      answer(
        routes.submit(
          post(`/api/sends/${id}/submit`, { transaction }, { token }),
          deps,
          context(id),
        ),
      ),
    status: (id: string) =>
      answer(routes.status(get(`/api/sends/${id}`, token), deps, context(id))),
    cancel: (id: string) =>
      answer(routes.cancel(post(`/api/sends/${id}/cancel`, {}, { token }), deps, context(id))),
  };
}

/** A plan request for `value` of `token` to the world's contact, at book change 1. */
export function planBody(world: RouteWorld, value = '0.05', token: TokenSymbol = 'SOL') {
  return {
    intent: { type: 'send', contact: 'Mummy', token, amount: { value, unit: 'token' } },
    wallet: world.wallet.address,
    bookChange: 1,
    language: 'en',
  };
}

/** Plans the world's send and returns the parsed answer, or throws with the refusal. */
export async function plannedOver(world: RouteWorld, value = '0.05', token: TokenSymbol = 'SOL') {
  const [status, body] = await callsOf(world).plan(planBody(world, value, token));
  if (status !== 201) throw new Error(`plan answered ${String(status)} ${JSON.stringify(body)}`);
  return PlanResponse.parse(body);
}

/**
 * What the browser does with a plan before any signature: its own check of
 * the server's transaction, on its own RPC (here the same scripted chain),
 * against an approval built from the user's choice, then the signature.
 */
export async function checkedAndSigned(
  world: RouteWorld,
  plan: PlanResponse,
  choice: Omit<SendChoice, 'contact'>,
) {
  const prepared = await prepareFromPlan(
    { ...choice, contact: { name: 'Mummy', address: world.recipient } },
    plan,
    'en',
    {
      wallet: world.wallet.address,
      check: (wire, approval) =>
        checkTransaction(wire, approval, {
          loadLookupTables: () => Promise.resolve({}),
          rpc: world.chain.rpc,
        }),
      lifeBound: () => Promise.resolve(world.chain.heights.confirmed + LIFETIME + LIFE_LAG_BLOCKS),
      now: Date.now,
    },
  );
  if (!prepared.ok) throw new Error(`the browser refused: ${JSON.stringify(prepared.refusal)}`);
  const signed = await signWire(plan.transaction, world.wallet);
  return { prepared: prepared.send, signed, signature: signatureOf(signed) };
}

export function signatureOf(signed: string): string {
  return getSignatureFromTransaction(
    getTransactionDecoder().decode(getBase64Encoder().encode(signed)),
  );
}

export const parseStatus = (body: unknown) => SendStatusResponse.parse(body);
export const parseReissue = (body: unknown) => ReissueResponse.parse(body);

/** Moves a proposal `minutes` into the past, as the owner (the database's clock decides expiry). */
export async function ageProposal(database: TestDatabase, id: string, minutes: number) {
  await database.asOwner(async (sql) => {
    await sql`alter table voxsol.proposals disable trigger proposals_check_transition`;
    await sql`
      update voxsol.proposals
      set created_at = created_at - make_interval(secs => ${minutes * 60}),
          expires_at = expires_at - make_interval(secs => ${minutes * 60}),
          status_changed_at = status_changed_at - make_interval(secs => ${minutes * 60})
      where id = ${id}
    `;
    await sql`alter table voxsol.proposals enable trigger proposals_check_transition`;
  });
}

/** The user's audit chain: each entry's kind and data, in order. */
export function auditOf(world: RouteWorld) {
  return world.db<{ kind: string; proposal_id: string | null; data: Record<string, unknown> }[]>`
    select kind, proposal_id, data from voxsol.audit_log where user_id = ${world.user.id} order by seq
  `;
}

/** A proposal's status as stored. */
export async function storedStatus(world: RouteWorld, id: string): Promise<string | undefined> {
  const rows = await world.db<{ status: string }[]>`
    select status from voxsol.proposals where id = ${id}
  `;
  return rows[0]?.status;
}
