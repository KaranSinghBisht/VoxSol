import type { Address } from '@solana/kit';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { ListLoad } from '@/features/screening/sanctions-list';
import { screenAddresses } from '@/features/screening/screen';
import type { LogValue } from '@/observability/server-log';
import type {
  Landed,
  PricedSnapshot,
  SendServerDeps,
  SendUser,
  ServerChain,
  ServerContact,
  SignatureState,
} from '../server/deps';
import {
  bytesAddress,
  scriptedRpc,
  sendScenario,
  throwawayWallet,
  type Scenario,
  type ScenarioOptions,
  type ScriptedRpc,
  type Wallet,
} from './chain-fixtures';
import { MemoryStore } from './memory-store';

/** 7 Dec 2026, 10:00 UTC. */
export const NOW = Date.parse('2026-12-07T10:00:00.000Z');
/** The block height every issued transaction starts from in these tests. */
export const HEIGHT = 1_000_000n;
/** Blocks a blockhash lives. */
export const LIFETIME = 150n;

/** SOL at $80, the stablecoins at $1, ₹90 to the dollar: ₹7,200 a SOL, ₹90 a USDC. */
export const PRICES: PricedSnapshot = {
  usdPrices: { SOL: 80, USDC: 1, USDT: 1 },
  inrPerUsd: 90,
  pricedAt: NOW - 5_000,
};

export interface FakeChain extends ServerChain {
  readonly rpc: ScriptedRpc;
  readonly sent: string[];
  heights: { confirmed: bigint; finalized: bigint };
  sendOutcome: 'accepted' | 'rejected' | 'unknown' | 'throws';
  statuses: SignatureState[];
  /** What has landed, by signature: both the server's and the browser's reads see it. */
  readonly landed: Map<string, SignatureState>;
  /** What the archive holds, by signature (getTransaction): nothing unless a test puts it there. */
  readonly archive: Map<string, Landed>;
  /** Slots a "not found" answer's context is behind the finalized point's. */
  statusBehind: bigint;
  /** Every status read fails, as an outage would. */
  statusFails: boolean;
  blockhashes: number;
}

/** A slot for a block height: anything that rises with it will do here. */
export const slotAt = (height: bigint): bigint => height + 400_000_000n;

export function fakeChain(rpc: ScriptedRpc): FakeChain {
  const chain: FakeChain = {
    rpc,
    observation: rpc,
    sent: [],
    heights: { confirmed: HEIGHT, finalized: HEIGHT - 32n },
    sendOutcome: 'accepted',
    statuses: [],
    landed: new Map(),
    archive: new Map(),
    statusBehind: 0n,
    statusFails: false,
    blockhashes: 0,
    latestBlockhash: () => {
      chain.blockhashes += 1;
      const blockhash = bytesAddress(100 + chain.blockhashes);
      return Promise.resolve({
        blockhash,
        lastValidBlockHeight: chain.heights.confirmed + LIFETIME,
      });
    },
    blockHeight: (commitment) => Promise.resolve(chain.heights[commitment]),
    finalizedPoint: () => {
      const height = chain.heights.finalized;
      return Promise.resolve({ height, slot: slotAt(height) });
    },
    sendTransaction: (wire) => {
      chain.sent.push(wire);
      if (chain.sendOutcome === 'throws') return Promise.reject(new Error('timeout'));
      return Promise.resolve(chain.sendOutcome);
    },
    signatureStatus: (signature) => {
      if (chain.statusFails) return Promise.reject(new Error('rpc down'));
      const contextSlot = slotAt(chain.heights.finalized) - chain.statusBehind;
      const notFound = { state: 'not_found', contextSlot } as const;
      return Promise.resolve(chain.statuses.shift() ?? chain.landed.get(signature) ?? notFound);
    },
    archivedTransaction: (signature) =>
      Promise.resolve(chain.archive.get(signature) ?? { state: 'absent' }),
  };
  return chain;
}

export interface World {
  readonly deps: SendServerDeps;
  readonly store: MemoryStore;
  readonly chain: FakeChain;
  /** The accounts the scripted RPC answers from: a test may change them between steps. */
  readonly scenario: Scenario;
  readonly logs: { readonly event: string; readonly fields: Readonly<Record<string, LogValue>> }[];
  readonly wallet: Wallet;
  readonly user: SendUser;
  readonly contact: ServerContact;
  /** Addresses screening lists. */
  readonly listed: Set<string>;
  sanctions: ListLoad | null;
  prices: PricedSnapshot | 'throws';
  now: number;
}

export interface WorldOptions extends Partial<Omit<ScenarioOptions, 'wallet' | 'recipient'>> {
  readonly token?: TokenSymbol;
  readonly amount?: bigint;
  readonly recipient?: Address;
  readonly contactName?: string;
}

function sanctionsFor(world: World): ListLoad {
  return {
    ok: true,
    list: {
      publishedOn: '2026-12-05',
      fetchedAt: world.now - 60_000,
      recordCount: 18_000,
      digitalCurrencyAddressCount: 800,
      solanaAddresses: [...world.listed].sort(),
    },
  };
}

/** A user with a wallet and one contact, a chain scripted for one send, and every stand-in. */
export async function makeWorld(options: WorldOptions = {}): Promise<World> {
  const wallet = await throwawayWallet();
  const recipient = options.recipient ?? (await throwawayWallet()).address;
  const token = options.token ?? 'SOL';
  const amount = options.amount ?? 50_000_000n;
  const scenario = await sendScenario({
    ...options,
    wallet: wallet.address,
    recipient,
    token,
    amount,
  });
  const contact = {
    id: 'c0ffee00-0000-4000-8000-000000000001',
    name: options.contactName ?? 'Mummy',
    address: recipient,
  };
  const world: World = {
    store: new MemoryStore({ change: 3, contacts: [contact] }, () => world.now),
    chain: fakeChain(scriptedRpc(scenario)),
    scenario,
    logs: [],
    wallet,
    user: { id: 'a11ce000-0000-4000-8000-000000000001', wallet: wallet.address, onboarded: true },
    contact,
    listed: new Set<string>(),
    sanctions: null,
    prices: PRICES,
    now: NOW,
    // Read afresh each time, so a test can change the world between steps.
    get deps() {
      return depsOf(world);
    },
  };
  return world;
}

function depsOf(world: World): SendServerDeps {
  return {
    store: world.store,
    chain: world.chain,
    screen: (addresses) =>
      Promise.resolve(
        screenAddresses(world.sanctions ?? sanctionsFor(world), addresses, world.now),
      ),
    prices: () =>
      world.prices === 'throws'
        ? Promise.reject(new Error('jupiter down'))
        : Promise.resolve(world.prices),
    clock: () => world.now,
    computeUnitPrice: 0n,
    log: (event, fields = {}) => {
      world.logs.push({ event, fields });
    },
  };
}

/** A send intent for the world's contact. */
export function sendIntent(
  world: World,
  amount: { value: string; unit: 'token' | 'inr' | 'usd' },
  token: TokenSymbol = 'SOL',
) {
  return {
    intent: { type: 'send' as const, contact: world.contact.name, token, amount },
    wallet: world.wallet.address,
    bookChange: world.store.book.change,
    language: 'en' as const,
  };
}
