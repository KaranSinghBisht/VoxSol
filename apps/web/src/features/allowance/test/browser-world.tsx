import { lamports, type Address } from '@solana/kit';
import { findAllowanceTokenAccount } from '@voxsol/allowance';
import { setTokenAccount, setUpBeta, USDC, USDT, WSOL, type Beta } from '@voxsol/allowance/testing';
import type { LiteSVM } from 'litesvm';
import type { ReactNode } from 'react';
import { SYSTEM_PROGRAM } from '@voxsol/solana/check';
import { onTestFinished, vi } from 'vitest';
import { SessionReportsProvider } from '@/features/auth/session-reports';
import { ChainProvider } from '@/features/chain/chain-provider';
import type { Holdings } from '@/features/portfolio/holdings';
import { readHoldingsResponse } from '@/features/portfolio/holdings-response';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { bareWindow } from '@/testing/settle';
import { openDeviceKeyStore } from '../device/store';
import { openPresetStore } from '../presets';
import { liteNode, NODE_URL, postSolPrice, setChainTime, type LiteNode } from './lite-node';
import { memoryDatabase, memoryLocks, type MemoryDatabase } from './memory';

export const ASHA = 'did:privy:asha';

type Rupees = Record<'SOL' | 'USDC' | 'USDT', number>;

/** What the portfolio says each token is worth in rupees: SOL at $150, a dollar at ₹90. */
const RUPEES: Readonly<Rupees> = { SOL: 13_500, USDC: 90, USDT: 90 };

export interface Browser {
  readonly node: LiteNode;
  /** What the page asked VoxSol's server, in order, each waiting for its answer. */
  readonly server: Asked[];
  readonly database: MemoryDatabase;
  /** The prices the portfolio gives from now on, in rupees. */
  readonly rupees: Rupees;
  /** The page's own providers, for runHook. */
  readonly around: (screen: ReactNode) => ReactNode;
}

/** The portfolio as VoxSol's server answers it. */
function portfolio(rupees: Readonly<Rupees>) {
  const row = (symbol: keyof Rupees, amount: string) => ({
    symbol,
    amount,
    price: rupees[symbol],
    value: Number(amount) * rupees[symbol],
    change24hPct: null,
  });
  return {
    currency: 'INR',
    fxDate: '2026-12-24',
    total: 144_000,
    change24hPct: null,
    partial: false,
    pricesUnavailable: false,
    tokens: [row('SOL', '10'), row('USDC', '100'), row('USDT', '0')],
    allowance: { state: 'none' },
    asOf: new Date().toISOString(),
  };
}

/** The same portfolio, as the page holds it. */
export function holdingsNow(): Holdings {
  const holdings = readHoldingsResponse(portfolio(RUPEES), 'INR');
  if (holdings === null) throw new Error('The portfolio could not be read.');
  return holdings;
}

/** One `fetch` for the page: the node, the portfolio, and VoxSol's other routes, which wait for the test. */
function connect(node: LiteNode, rupees: Readonly<Rupees>): Asked[] {
  const server = fakeServer();
  const ask = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (url.startsWith(NODE_URL)) return node.fetch(url, init);
    if (url.startsWith('/api/portfolio')) return Promise.resolve(Response.json(portfolio(rupees)));
    return ask(url, init);
  });
  return server;
}

/** The clock's own functions, asked for by name each time, so a test may fake them later. */
const timers = {
  setTimeout: (work: () => void, ms?: number) => setTimeout(work, ms),
  clearTimeout: (timer?: NodeJS.Timeout) => {
    clearTimeout(timer);
  },
  setInterval: (work: () => void, ms?: number) => setInterval(work, ms),
  clearInterval: (timer?: NodeJS.Timeout) => {
    clearInterval(timer);
  },
};

/** A phone's window, for someone who asked for less motion. */
const SCREEN = {
  innerWidth: 390,
  innerHeight: 844,
  matchMedia: () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }),
};

/** A window that remembers what the page stores, and hears what the browser tells it. */
function pageWindow(): EventTarget & { readonly localStorage: Storage } {
  const kept = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  } as Storage;
  return Object.assign(new EventTarget(), { localStorage }, SCREEN, timers);
}

/**
 * For tests: the page is on a device nobody has used yet, with nothing
 * stored and no key. `keeps` is whether the browser promises never to clear
 * what the page stores.
 */
export function newDevice(keeps = true) {
  const database = memoryDatabase();
  const promised = () => Promise.resolve(keeps);
  const storage = { persist: promised, persisted: promised };
  vi.stubGlobal('indexedDB', database.factory);
  vi.stubGlobal('navigator', { locks: memoryLocks(), storage, languages: ['en-IN'] });
  bareWindow();
  vi.stubGlobal('window', pageWindow());
  return database;
}

/**
 * For tests: a browser on a chain. Its storage, locks and server are in
 * memory, its RPC reaches the real Swig program (lite-node.ts), and the app's
 * own code runs on top of them. It is gone when the test ends.
 */
export function openBrowser(svm: LiteSVM, keeps = true): Browser {
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const node = liteNode(svm);
  const database = newDevice(keeps);
  const rupees = { ...RUPEES };
  return {
    node,
    server: connect(node, rupees),
    database,
    rupees,
    around: (screen) => (
      <SessionReportsProvider userId={ASHA}>
        <ChainProvider rpcUrls={[NODE_URL]}>{screen}</ChainProvider>
      </SessionReportsProvider>
    ),
  };
}

export interface AllowanceBrowser extends Browser {
  readonly beta: Beta;
  /** A contact the allowance may pay. */
  readonly friend: Address;
  /** Changes what the allowance holds of a token, as a payment from elsewhere would. */
  readonly hold: (mint: Address, amount: bigint) => void;
  /** Sets the lamports the device key pays its fees from. */
  readonly setFeeMoney: (amount: bigint) => void;
  /** The contact closes their USDC account. */
  readonly closePayee: () => void;
}

/** A plain account: lamports, and nothing in it. Zero lamports is no account at all. */
function setPlain(svm: LiteSVM, address: Address, amount: bigint): void {
  const plain = { data: new Uint8Array(), executable: false, space: 0n };
  svm.setAccount({ ...plain, address, lamports: lamports(amount), programAddress: SYSTEM_PROGRAM });
}

async function holder({ svm, plan }: Beta): Promise<AllowanceBrowser['hold']> {
  const { wallet } = plan.accounts;
  const at = new Map<Address, Address>();
  for (const mint of [WSOL, USDC, USDT])
    at.set(mint, await findAllowanceTokenAccount(wallet, mint));
  return (mint, amount) => {
    const account = at.get(mint);
    if (account === undefined) throw new Error('The allowance has no account for that token.');
    setTokenAccount(svm, account, mint, wallet, amount);
  };
}

/** Puts an allowance's key and preset into this browser, as setting it up here would have. */
async function keep(beta: Beta): Promise<void> {
  const store = await openDeviceKeyStore();
  await store.putIfAbsent({ userId: ASHA, keyPair: beta.device.keyPair });
  const presets = await openPresetStore();
  await presets.put({
    userId: ASHA,
    n: 0,
    id: new Uint8Array(32),
    config: beta.plan.accounts.config,
    device: beta.device.address,
    preset: beta.plan.preset,
    journaled: true,
  });
}

/** A browser that set up an allowance: 0.05 wrapped SOL, 10 USDC and 5 USDT, three contacts. */
export async function allowanceBrowser(): Promise<AllowanceBrowser> {
  const beta = await setUpBeta();
  setChainTime(beta.svm, BigInt(Math.floor(Date.now() / 1000)));
  postSolPrice(beta.svm);
  const browser = openBrowser(beta.svm);
  await keep(beta);
  const [payee] = beta.contacts;
  if (payee === undefined) throw new Error('The beta allowance has no contact.');
  return {
    ...browser,
    beta,
    friend: payee.owner.address,
    hold: await holder(beta),
    setFeeMoney: (amount) => {
      setPlain(beta.svm, beta.device.address, amount);
    },
    closePayee: () => {
      setPlain(beta.svm, payee.usdc, 0n);
    },
  };
}
