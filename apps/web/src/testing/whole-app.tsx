import type { Address, KeyPairSigner } from '@solana/kit';
import { findAllowanceTokenAccount } from '@voxsol/allowance';
import { applyContactChange, verifiedContactChange, type Db, type User } from '@voxsol/db';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import { addressBookHash, type BookContact } from '@voxsol/solana/message';
import { expect, onTestFinished, vi } from 'vitest';
import { NODE_URL } from '@/features/allowance/test/lite-node';
import { newcomer, type Newcomer } from '@/features/allowance/test/setup-page';
import { accountAt } from '@/features/allowance/test/spend-chain';
import { amountOf } from '@/features/allowance/test/spend-craft';
import { inTime } from '@/features/allowance/test/waits';
import { PrivyAccount } from '@/features/auth/privy-account';
import { signedChange } from '@/features/contacts/server/test/change-helpers';
import { postgresSanctionsStore } from '@/features/screening/server/postgres-store';
import {
  APP_ID,
  embeddedSolana,
  newPrivyUserId,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import { startTestDatabase, type TestDatabase } from '@/server/test/support/test-database';
import { onboardedUser } from '@/server/test/support/test-wallet';
import { openJupiter, type Jupiter } from './jupiter';
import { openPage, type Page, type PageOptions } from './open-page';
import type { Held, PrivySession } from './privy-session';
import { settledUntil } from './settle';
import { openSite } from './site';

/** What a test file's mocks read: who is signed in, and the database the site opens. */
export interface HeldApp extends Held {
  db: Db | null;
}

/** What outlives a test: the database and Privy's keys, as one server instance has them. */
export interface Deployment {
  readonly database: TestDatabase;
  readonly privy: TestPrivy;
}

/** Starts the site's database, with today's sanctions list in it. Once a file: it takes a second or two. */
export async function deploy(held: HeldApp, listed: readonly Address[] = []): Promise<Deployment> {
  const [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
  held.db = database.app;
  const list = {
    publishedOn: new Date().toISOString().slice(0, 10),
    fetchedAt: Date.now(),
    recordCount: 1,
    digitalCurrencyAddressCount: listed.length,
    solanaAddresses: [...listed].sort(),
  };
  const download = { lastModified: null, etag: null };
  await postgresSanctionsStore(database.app).write(list, { download, warnings: [] });
  return { database, privy };
}

/** What Jupiter's prices and the European Central Bank say: SOL at $150, a dollar at ₹90. */
const USD: Readonly<Record<string, number>> = {
  [TOKENS.SOL.mint]: 150,
  [TOKENS.USDC.mint]: 1,
  [TOKENS.USDT.mint]: 1,
};

/** Everything outside VoxSol that it asks, but Solana itself. */
function outside(url: string, { privy }: Deployment): Response {
  if (url === `https://api.privy.io/v1/apps/${APP_ID}/jwks.json`) {
    return Response.json(privy.published);
  }
  if (url.startsWith('https://api.jup.ag/price/v3')) {
    const rows = Object.entries(USD).map(([mint, usdPrice]) => [
      mint,
      { usdPrice, priceChange24h: 2 },
    ]);
    return Response.json(Object.fromEntries(rows));
  }
  if (url.startsWith('https://api.frankfurter.dev/')) {
    const date = new Date().toISOString().slice(0, 10);
    return Response.json({ base: 'USD', date, rates: { INR: 90 } });
  }
  throw new Error(`Nothing answers ${url} in this test.`);
}

export type Said = Readonly<Record<string, unknown>>;

/** What passes between the page and the world, for a test to watch or to falsify. */
export interface Wire {
  /** How many questions wait for an answer now. */
  asking: number;
  /** Every request to VoxSol's own server, such as "POST /api/sends". */
  readonly asked: string[];
  /**
   * Requests it refused as asked too often. Its limits are there to stop a
   * loop, never a person, so any left here fails the test: a test about the
   * limits themselves empties it.
   */
  tooOften: string[];
  /** Changes what VoxSol's server tells the page, as a server that lies would. */
  lie: ((asked: string, said: Said) => Said | Promise<Said>) | null;
  /** What went wrong in the lie itself, which the page would only take for a lost connection. */
  broken: Error | null;
  /**
   * Which requests to VoxSol's server a bad connection loses: on their way
   * there, so the server never hears of them, or on the way back, so it acts
   * and the page never hears.
   */
  loses: ((asked: string) => 'question' | 'answer' | null) | null;
  /** Another service VoxSol's server asks, such as the language model: the test answers for it. */
  service: ((url: string, init?: RequestInit) => Response | Promise<Response> | null) | null;
}

/** Someone who has just signed in to VoxSol for the first time. Their wallet has money in it. */
export interface Arrival extends Newcomer {
  readonly session: PrivySession;
  readonly wire: Wire;
  readonly jupiter: Jupiter;
}

/** Someone who uses VoxSol: past first use, and with Mummy, Ravi and Didi saved. */
export interface Member extends Arrival {
  readonly user: User;
  /** Changes their contacts from another device, signed by them as the app does it. */
  readonly contacts: (action: 'add' | 'remove', name: string, address: Address) => Promise<void>;
}

/**
 * Puts signed changes straight into the book, so a test spends none of the
 * person's requests. What is signed is the book each one leaves, even one
 * today's rules for names refuse: an older version of the app may have made it.
 */
function bookOf(db: Db, user: User, signer: { keys: CryptoKeyPair; address: Address }) {
  let book: readonly BookContact[] = [];
  let changes = 0;
  return async (action: 'add' | 'remove', name: string, address: Address): Promise<void> => {
    const signedAt = new Date().toISOString();
    const others = book.filter((each) => each.name !== name);
    const after = action === 'add' ? [...others, { name, address }] : others;
    const bookAfter = await addressBookHash(after);
    if (bookAfter === null) throw new Error(`No book can hold "${name}".`);
    changes += 1;
    const signed = await signedChange(signer, book, { action, name, address }, changes, {
      signedAt,
      bookAfter,
    });
    const row = {
      action,
      name,
      address,
      changeNumber: changes,
      bookHash: signed.bookAfter,
      signer: signed.wallet,
      signature: signed.signature,
      signedAt: new Date(signedAt),
    };
    await applyContactChange(db, user.id, verifiedContactChange(row));
    book = after;
  };
}

async function signIn(person: Newcomer, { privy }: Deployment): Promise<PrivySession> {
  const { keyPair, address } = person.main;
  const userId = newPrivyUserId();
  return {
    userId,
    wallet: address,
    keys: keyPair,
    accessToken: await privy.tokenFor(userId),
    identityToken: await privy.identityTokenFor(userId, [embeddedSolana(address)]),
    enrolled: true,
    asked: 0,
    passkey: () => Promise.resolve(),
    beforeSigning: null,
    before: {},
  };
}

/** VoxSol's server as the page hears it: what it says, or what the test makes of it. */
function heard(wire: Wire): (path: string, init?: RequestInit) => Promise<Response> {
  const site = openSite();
  return async (path, init) => {
    const asked = `${init?.method ?? 'GET'} ${path}`;
    wire.asked.push(asked);
    const lost = wire.loses?.(asked) ?? null;
    if (lost === 'question') throw new TypeError('Failed to fetch');
    const answer = await site(path, init);
    if (answer.status === 429) wire.tooOften.push(asked);
    if (lost === 'answer') throw new TypeError('Failed to fetch');
    // It lies to the person's page. What it tells Claude is not the page's to check.
    if (wire.lie === null || !answer.ok || !path.startsWith('/api/')) return answer;
    const said = (await answer.json()) as Said;
    try {
      return Response.json(await wire.lie(asked, said), { status: answer.status });
    } catch (error) {
      wire.broken = new Error('The lie itself went wrong.', { cause: error });
      throw wire.broken;
    }
  };
}

/** One `fetch` for the page and the server both, as each reaches the world. */
function connect(person: Newcomer, deployment: Deployment, jupiter: Jupiter): Wire {
  const wire: Wire = {
    asking: 0,
    asked: [],
    tooOften: [],
    lie: null,
    broken: null,
    loses: null,
    service: null,
  };
  const site = heard(wire);
  const solana = [NODE_URL, 'https://mainnet.helius-rpc.com/'];
  const reach = (url: string, init?: RequestInit) => {
    if (url.startsWith('/')) return site(url, init);
    if (solana.some((node) => url.startsWith(node))) return person.node.fetch(url, init);
    if (url.startsWith('https://api.jup.ag/swap/v2/')) return jupiter.fetch(url, init);
    return Promise.resolve(wire.service?.(url, init) ?? outside(url, deployment));
  };
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    wire.asking += 1;
    try {
      return await reach(input.toString(), init);
    } finally {
      wire.asking -= 1;
    }
  });
  // A page that closes may leave a question behind. It is answered here, not in the next test.
  onTestFinished(async () => {
    await settledUntil(
      () => wire.asking === 0,
      () => `Still unanswered after the page closed: ${wire.asked.at(-1) ?? 'nothing'}`,
    );
    vi.unstubAllEnvs();
    if (wire.broken !== null) throw wire.broken;
    expect(wire.tooOften).toEqual([]);
  });
  return wire;
}

/** For tests: someone who has just signed in for the first time, on this phone, maybe with a wallet the test knows. */
export async function arrival(
  held: HeldApp,
  deployment: Deployment,
  key?: KeyPairSigner,
): Promise<Arrival> {
  const person = await newcomer(true, key);
  const session = await signIn(person, deployment);
  held.privy = session;
  held.starting = undefined;
  held.screens = undefined;
  const jupiter = await openJupiter(person.node);
  return { ...person, session, jupiter, wire: connect(person, deployment, jupiter) };
}

/** For tests: someone who has used VoxSol before, signed in on this phone. */
export async function member(held: HeldApp, deployment: Deployment): Promise<Member> {
  const person = await arrival(held, deployment);
  const { session, main } = person;
  const { app } = deployment.database;
  const user = await onboardedUser(app, session.userId, main.address);
  const contacts = bookOf(app, user, { keys: session.keys, address: main.address });
  await contacts('add', 'Mummy', person.mummy);
  await contacts('add', 'Ravi', person.ravi);
  await contacts('add', 'Didi', person.didi);
  return { ...person, user, contacts };
}

/** What an address has of a token on the chain, in base units: lamports, for SOL. */
export async function moneyOf(
  { node: { svm } }: Arrival,
  owner: Address,
  token: TokenSymbol,
): Promise<bigint> {
  if (token === 'SOL') return accountAt(svm, owner)?.lamports ?? 0n;
  const account = accountAt(
    svm,
    await findAllowanceTokenAccount(owner, TOKENS[token].mint as Address),
  );
  return account === null ? 0n : amountOf(account);
}

/**
 * After `fakeWaits`: the page's own waits go by quickly, but about as fast as
 * they really would while anything is being asked, so no answer comes late.
 */
export function goesOn({ wire }: Arrival, page: Page, ready: () => boolean): Promise<void> {
  return inTime(page, ready, () => (wire.asking > 0 ? 5 : 500));
}

/** The same, until the screen says this. */
export function comesTo(person: Arrival, page: Page, words: string): Promise<void> {
  return goesOn(person, page, () => page.words().includes(words));
}

/** Opens VoxSol as that person has it: every signed-in screen, over the whole site. */
export function openApp(options: Pick<PageOptions, 'locale'> = {}): Promise<Page> {
  return openPage(
    <PrivyAccount
      appId={APP_ID}
      rpcUrls={[NODE_URL]}
      openLogin={false}
      inApp={{ kind: 'none', pageUrl: null }}
      regionAllowed
      onSignedInChange={() => undefined}
    />,
    options,
  );
}
