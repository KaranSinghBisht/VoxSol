/**
 * One run of the allowance on a copy of mainnet: setup, a payment, swaps of
 * SOL to USDC, of USDC to USDT and back, Stop, the fee float home, then Move
 * home. It uses the gate functions the screens call, on Jupiter's own quotes.
 * It reads mainnet and signs nothing there.
 */
import {
  address,
  generateKeyPairSigner,
  getAddressFromPublicKey,
  getBase58Decoder,
  getBase64Decoder,
  getBase64Encoder,
  getTransactionDecoder,
  isAddress,
  lamports,
  type Address,
  type EncodedAccount,
  type KeyPairSigner,
} from '@solana/kit';
import { readAllowance } from '@voxsol/allowance';
import {
  createSvm,
  DOLLAR,
  fundAta,
  setAllMints,
  SOL,
  USDC,
  USDT,
  WSOL,
} from '@voxsol/allowance/testing';
import { identifyInstruction } from '@voxsol/solana/check';
import { decodeTransaction, type DecodedTransaction } from '@voxsol/solana/decode';
import {
  createJupiterClient,
  createRateLimiter,
  JupiterError,
  systemClock,
  type Build,
  type BuildInstruction,
  type JupiterClient,
} from '@voxsol/solana/jupiter';
import {
  LAMPORTS_PER_SIGNATURE,
  parseTokenAccount,
  type ObservedChange,
  type RawAccount,
  type SimulationAnswer,
} from '@voxsol/solana/observe';
import { FailedTransactionMetadata, type LiteSVM } from 'litesvm';
import { describe, expect, it } from 'vitest';
import { readBalances, type BalancesRead } from '@/features/allowance/balances';
import { draftSetup, type DraftResult } from '@/features/allowance/draft-setup';
import type { Persistence } from '@/features/allowance/device/persistence';
import {
  allowanceJournal,
  followAllowance,
  gateMoveHome,
  gatePay,
  gateSetupStep,
  gateTrade,
  gateStop,
  gateSweep,
  submitAllowance,
  submitSpend,
  type AllowancePermit,
  type ExitFacts,
  type Journal,
  type SetupDeps,
  type SetupFacts,
  type SpendDeps,
} from '@/features/allowance/gate';
import type { SpendChain, SpendLoaded, TradeAsk } from '@/features/allowance/gate/spend-types';
import { excludedNext } from '@/features/allowance/spend/retry';
import { routeAsk } from '@/features/allowance/spend/route-ask';
import { RouteRequest } from '@/features/allowance/spend/route-schema';
import { sizeAllowance, type SolFeed } from '@/features/allowance/sizing';
import { accountAt } from '@/features/allowance/test/spend-chain';
import { fakeDeviceKeyStore } from '@/features/allowance/test/fake-idb';
import {
  createLiteChain,
  createLiteObserve,
  type LiteChain,
} from '@/features/allowance/test/litesvm-chain';
import { memoryDatabase, memoryLocks } from '@/features/allowance/test/memory';
import {
  CLOCK_SYSVAR,
  PYTH_SOL_USD_ACCOUNT,
  readSolUsd,
  type SolUsdPrice,
} from '@/features/chain/sol-usd-oracle';
import type { BookEntry } from '@/features/contacts/verify-book';
import { signAllowance } from '@/features/signing/sign-allowance';
import type { SigningDeps } from '@/features/signing/sign-steps';
import { consumePermit, unsignedWire } from '@/features/allowance/gate/permit';
import { signLikePrivy } from '@/features/signing/test/checked-send';
import { copyFromMainnet } from '../../../packages/allowance/live/fork';
import { readAccounts } from '../../../packages/allowance/live/mainnet';
import { say } from './support';

const USER = 'rehearsal';
const NOW = 1_700_000_000_000;
const QUOTES = 12;
/** The same stand-in the setup tests pass. This run has no portfolio price. */
const SOL_FEED: SolFeed = { price: 15_000_000_000n, conf: 15_000_000n, portfolio: 15_000_000_000n };
const HANG = (): Promise<void> => new Promise(() => undefined);
const MICRO = 1_000_000n;
const TABLES = new Map<Address, readonly Address[]>();

const FAILED: SimulationAnswer = {
  failed: true,
  accounts: null,
  fee: null,
  preBalances: null,
  preTokenBalances: null,
  loadedAddresses: null,
};
const UNREAD: SimulationAnswer = { ...FAILED, failed: false };

type Drafted = Extract<DraftResult, { ok: true }>;

interface Amounts {
  readonly sol: bigint;
  readonly usdc: bigint;
  readonly usdt: bigint;
  readonly swap: bigint;
  readonly pay: bigint;
}

interface World {
  readonly svm: LiteSVM;
  readonly main: KeyPairSigner;
  readonly deviceKeys: CryptoKeyPair;
  readonly device: Address;
  readonly contact: Address;
  readonly drafted: Drafted;
  readonly chain: LiteChain;
  readonly spend: SpendChain;
  readonly journal: Journal;
  readonly locks: LockManager;
  readonly amounts: Amounts;
  readonly oracle: { price: SolUsdPrice | null };
  readonly failure: { text: string };
}

/** What one swap gives, and for what. */
interface Swap {
  readonly from: Address;
  readonly to: Address;
  readonly amount: bigint;
}

function keysPresent(): boolean {
  return (process.env.HELIUS_API_KEY ?? '') !== '' && (process.env.JUPITER_API_KEY ?? '') !== '';
}

function persistence(): Persistence {
  return { persist: () => Promise.resolve(true), persisted: () => Promise.resolve(true) };
}

function half(total: bigint): bigint {
  return total < 2n ? total : total / 2n;
}

function amountsOf(
  value: Extract<ReturnType<typeof sizeAllowance>, { ok: true }>['value'],
): Amounts {
  const row = (symbol: 'SOL' | 'USDC' | 'USDT') =>
    value.tokens.find((token) => token.symbol === symbol);
  const sol = row('SOL');
  const usdc = row('USDC');
  const usdt = row('USDT');
  if (sol === undefined || usdc === undefined || usdt === undefined) {
    throw new Error('value_unknown');
  }
  return {
    sol: sol.ceiling,
    usdc: usdc.ceiling,
    usdt: usdt.ceiling,
    swap: half(sol.tradeTotal),
    pay: half(usdc.payTotal),
  };
}

function mainSigning(main: KeyPairSigner): SigningDeps {
  return {
    signer: {
      wallet: main.address,
      mfaEnrolled: true,
      promptMfa: () => Promise.resolve(),
      cancelMfa: () => undefined,
      signMessage: () => Promise.resolve(new Uint8Array()),
      signTransaction: (bytes) => signLikePrivy(bytes, main.keyPair, main.address),
    },
    supported: true,
    now: () => NOW,
  };
}

function balanceRead(svm: LiteSVM): BalancesRead {
  return {
    account: (at) => Promise.resolve(accountAt(svm, at)),
    accounts: (addresses) =>
      Promise.resolve({
        slot: svm.getClock().slot,
        accounts: addresses.map((at) => accountAt(svm, at)),
      }),
    rentExemption: (length) => Promise.resolve(svm.minimumBalanceForRentExemption(BigInt(length))),
  };
}

function loadTables(wanted: readonly Address[]): Promise<Record<Address, readonly Address[]>> {
  const loaded: Record<Address, readonly Address[]> = {};
  for (const table of wanted) loaded[table] = TABLES.get(table) ?? [];
  return Promise.resolve(loaded);
}

/** The route's tables, so the check decodes the same accounts LiteSVM will load. */
function rememberTables(build: Build): void {
  TABLES.clear();
  for (const [at, held] of Object.entries(build.addressLookupTables)) {
    if (isAddress(at)) TABLES.set(at, held.filter(isAddress));
  }
}

function touchedOf(build: Build): Address[] {
  const { setup, swap, cleanup, other } = build.instructions;
  const instructions = [...setup, swap, ...other];
  if (cleanup !== null) instructions.push(cleanup);
  const raw = instructions.flatMap((ix) => [
    ix.programAddress,
    ...ix.accounts.map((account) => account.address),
  ]);
  return [...raw, ...Object.keys(build.addressLookupTables)].filter(isAddress);
}

function priorityFee(transaction: DecodedTransaction): bigint {
  let limit: number | null = null;
  let price = 0n;
  for (const ix of transaction.instructions) {
    const kind = identifyInstruction(ix.programAddress, ix.data, ix.accounts);
    const view = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength);
    if (kind === 'compute_budget.set_compute_unit_limit' && ix.data.length >= 5) {
      limit = view.getUint32(1, true);
    }
    if (kind === 'compute_budget.set_compute_unit_price' && ix.data.length >= 9) {
      price = view.getBigUint64(1, true);
    }
  }
  return (BigInt(limit ?? 0) * price + MICRO - 1n) / MICRO;
}

function extrasOf(svm: LiteSVM, transaction: DecodedTransaction) {
  const preBalances = transaction.accounts.map(
    (account) => accountAt(svm, account.address)?.lamports ?? 0n,
  );
  const preTokenBalances = transaction.accounts.flatMap((account, accountIndex) => {
    const raw = accountAt(svm, account.address);
    const parsed = raw === null ? null : parseTokenAccount(raw);
    return parsed === null ? [] : [{ accountIndex, amount: parsed.amount }];
  });
  const fee =
    LAMPORTS_PER_SIGNATURE * BigInt(transaction.signers.length) + priorityFee(transaction);
  return { fee, preBalances, preTokenBalances, loadedAddresses: transaction.loadedAddresses };
}

function posted(
  addresses: readonly Address[],
  before: readonly (RawAccount | null)[],
  posts: readonly EncodedAccount[],
  writable: ReadonlySet<Address>,
): (RawAccount | null)[] {
  const found = new Map(
    posts.map((post) => [
      post.address,
      {
        lamports: post.lamports,
        programOwner: post.programAddress,
        executable: post.executable,
        data: Uint8Array.from(post.data),
      },
    ]),
  );
  return addresses.map((at, index) => {
    const row = found.get(at);
    if (row !== undefined) return row;
    if (writable.has(at)) return null;
    return before[index] ?? null;
  });
}

async function simulateSpend(
  svm: LiteSVM,
  box: { text: string },
  wire: string,
  addresses: readonly Address[],
  minContextSlot: bigint,
): Promise<{ readonly slot: bigint; readonly answer: SimulationAnswer } | null> {
  const slot = svm.getClock().slot;
  if (slot < minContextSlot) {
    box.text = 'behind';
    return null;
  }
  const decoded = await decodeTransaction(wire, loadTables);
  if (!decoded.ok) {
    box.text = 'decode';
    return { slot, answer: UNREAD };
  }
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const before = addresses.map((at) => accountAt(svm, at));
  const writable = new Set(
    decoded.value.accounts.filter((account) => account.writable).map((account) => account.address),
  );
  svm.withSigverify(false);
  try {
    const result = svm.simulateTransaction(transaction);
    if (result instanceof FailedTransactionMetadata) {
      box.text = result.meta().logs().join('\n');
      return { slot, answer: FAILED };
    }
    return {
      slot,
      answer: {
        failed: false,
        accounts: posted(addresses, before, result.postAccounts(), writable),
        ...extrasOf(svm, decoded.value),
      },
    };
  } catch {
    box.text = 'simulation_unavailable';
    return { slot, answer: UNREAD };
  } finally {
    svm.withSigverify(true);
  }
}

function spendChain(
  svm: LiteSVM,
  box: { text: string },
  oracle: { price: SolUsdPrice | null },
): SpendChain {
  return {
    getLatestBlockhash: () => {
      const slot = svm.getClock().slot;
      return Promise.resolve({
        ok: true,
        value: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: slot + 150n, slot },
      });
    },
    getAccounts: (addresses) =>
      Promise.resolve({
        slot: svm.getClock().slot,
        accounts: addresses.map((at) => accountAt(svm, at)),
      }),
    readOracle: (minContextSlot) => {
      if (svm.getClock().slot < minContextSlot) return Promise.resolve(null);
      return Promise.resolve(oracle.price);
    },
    check: { loadLookupTables: loadTables },
    sendTransaction: (encoded) => {
      const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(encoded));
      const result = svm.sendTransaction(transaction);
      if (result instanceof FailedTransactionMetadata) {
        box.text = result.meta().logs().join('\n');
        return Promise.resolve({ ok: false as const, failure: 'refused' as const });
      }
      return Promise.resolve({
        ok: true as const,
        value: getBase58Decoder().decode(result.signature()),
      });
    },
    simulate: (wire, addresses, minContextSlot) =>
      simulateSpend(svm, box, wire, addresses, minContextSlot),
  };
}

function expectBalances(svm: LiteSVM, observed: ObservedChange): void {
  for (const row of observed.accounts) {
    const live = accountAt(svm, row.address);
    const want = row.after === null ? 0n : row.after.lamports;
    expect(live === null ? 0n : live.lamports, row.address).toBe(want);
    const token = row.after?.token ?? null;
    if (token === null) continue;
    const parsed = live === null ? null : parseTokenAccount(live);
    expect(parsed === null ? null : parsed.amount, row.address).toBe(token.amount);
  }
}

function sayObserved(label: string, observed: ObservedChange): void {
  const before = observed.wallet.lamportsBefore.toString();
  const after = observed.wallet.lamportsAfter.toString();
  say(`${label} The simulation moved that wallet from ${before} to ${after} lamports.`);
}

async function signWithDevice(world: World, permit: AllowancePermit): Promise<Uint8Array> {
  if (!consumePermit(permit, world.device)) throw new Error('not_checked');
  const wire = unsignedWire(permit);
  if (wire === null) throw new Error('not_checked');
  return signLikePrivy(wire, world.deviceKeys, world.device);
}

async function postPermit(
  world: World,
  permit: AllowancePermit,
  bytes: Uint8Array,
  spend: boolean,
): Promise<void> {
  const posted = spend
    ? await submitSpend(world.locks, {
        permit,
        signed: bytes,
        userId: USER,
        chain: world.spend,
        journal: world.journal,
        delay: HANG,
        deviceAddress: () => Promise.resolve(world.device),
      })
    : await submitAllowance({
        permit,
        signed: bytes,
        userId: USER,
        chain: world.chain,
        journal: world.journal,
        delay: HANG,
        // The browser's preset store marks only the setup's own config; this stands in for it.
        markStarted: (_user, config) => Promise.resolve(config === world.drafted.config),
      });
  if (!posted.ok) throw new Error(posted.code);
  if (!posted.accepted) throw new Error('send_refused');
  const followed = await followAllowance(world.chain, posted.sent, world.journal, HANG);
  if (followed.verdict !== 'final') throw new Error(followed.verdict);
}

function setupDeps(world: World): SetupDeps {
  return {
    chain: world.chain,
    observe: createLiteObserve(world.svm),
    now: () => NOW,
    journal: world.journal,
    locks: world.locks,
    userId: USER,
    pin: () => Promise.resolve({ ok: true, slot: world.svm.getClock().slot }),
    delay: HANG,
    deviceAddress: () => Promise.resolve(world.device),
  };
}

function spendDeps(world: World): SpendDeps {
  return {
    userId: USER,
    journal: world.journal,
    now: () => NOW,
    chain: world.spend,
    load: () => loadSpend(world),
    delay: HANG,
  };
}

async function loadSpend(world: World): Promise<SpendLoaded | null> {
  const raw = accountAt(world.svm, world.drafted.config);
  const device = accountAt(world.svm, world.device);
  if (raw === null || device === null) return null;
  const slot = world.svm.getClock().slot;
  const balances = await readBalances(
    world.drafted.config,
    world.main.address,
    balanceRead(world.svm),
  );
  if (!balances.ok) return null;
  return {
    config: world.drafted.config,
    bytes: raw.data,
    slot,
    view: readAllowance(raw.data, slot),
    balances: balances.balances,
    pin: { ok: true, slot },
    preset: world.drafted.plan.preset,
    feeLamports: device.lamports,
    device: world.device,
    session: world.main.address,
  };
}

async function factsOf(world: World): Promise<ExitFacts> {
  const raw = accountAt(world.svm, world.drafted.config);
  if (raw === null) throw new Error('chain_unavailable');
  const slot = world.svm.getClock().slot;
  const view = readAllowance(raw.data, slot);
  const balances = await readBalances(
    world.drafted.config,
    world.main.address,
    balanceRead(world.svm),
  );
  if (!balances.ok) throw new Error('chain_unavailable');
  return {
    account: {
      kind: 'ours',
      n: world.drafted.n,
      config: world.drafted.config,
      view,
      hasRoles: view.roles.some((role) => role.id !== 0),
      rentClaimer: view.rentClaimer,
      data: raw.data,
    },
    balances: balances.balances,
    session: world.main.address,
  };
}

async function draftedFor(
  main: Address,
  contact: BookEntry,
  amounts: Amounts,
  store: ReturnType<typeof fakeDeviceKeyStore>,
): Promise<Drafted> {
  const result = await draftSetup(
    {
      userId: USER,
      wallet: main,
      contacts: [contact],
      amounts,
      quote: 90,
      sol: SOL_FEED,
      discovery: { ok: true, accounts: [], nextAbsent: { n: 0, config: main } },
      occupancy: [],
      started: [],
      recipient: () => Promise.resolve(null),
    },
    { store, persistence: persistence() },
  );
  if (!result.ok) throw new Error(result.code);
  // One contact's trade role and pay role fit together, so setup is the
  // create and one role transaction. Three contacts is what takes a third.
  if (result.plan.transactions.length !== 2) throw new Error('invalid_input');
  return result;
}

async function prepared(): Promise<World> {
  const sized = sizeAllowance(90, SOL_FEED, true);
  if (!sized.ok) throw new Error(sized.code);
  const amounts = amountsOf(sized.value);
  const svm = createSvm();
  setAllMints(svm);
  const main = await generateKeyPairSigner();
  const contact = await generateKeyPairSigner();
  svm.airdrop(main.address, lamports(10n * SOL));
  await fundAta(svm, main.address, USDC, amounts.usdc);
  await fundAta(svm, main.address, USDT, amounts.usdt);
  await fundAta(svm, contact.address, USDC, 1n);
  const store = fakeDeviceKeyStore();
  const drafted = await draftedFor(
    main.address,
    { name: 'Asha', address: contact.address, setAside: null },
    amounts,
    store,
  );
  const record = await store.get(USER);
  if (record === null) throw new Error('device_unavailable');
  const device = await getAddressFromPublicKey(record.keyPair.publicKey);
  if (device !== drafted.input.device) throw new Error('device_unavailable');
  const database = memoryDatabase();
  const failure = { text: '' };
  const oracle = { price: null };
  return {
    svm,
    main,
    deviceKeys: record.keyPair,
    device,
    contact: contact.address,
    drafted,
    chain: createLiteChain(svm),
    spend: spendChain(svm, failure, oracle),
    journal: allowanceJournal(() => database.factory),
    locks: memoryLocks(),
    amounts,
    oracle,
    failure,
  };
}

async function oneSetup(
  world: World,
  step: number,
  previous: Uint8Array | null,
): Promise<Uint8Array> {
  const facts = (): Promise<SetupFacts> =>
    Promise.resolve({
      session: world.main.address,
      input: world.drafted.input,
      config: world.drafted.config,
      previousConfig: previous,
      n: world.drafted.n,
    });
  const gated = await gateSetupStep(facts, step, setupDeps(world));
  if (!gated.ok) {
    say(`Setup transaction ${String(step + 1)} was refused (${gated.code}).`);
    throw new Error(gated.code);
  }
  const signed = await signAllowance(mainSigning(world.main), gated.permit, () =>
    Promise.resolve(gated.permit),
  );
  if (!signed.ok) throw new Error(signed.failure);
  await postPermit(world, signed.value.permit, signed.value.bytes, false);
  expectBalances(world.svm, gated.permit.summary.observed);
  const total = String(world.drafted.plan.transactions.length);
  sayObserved(
    `Setup transaction ${String(step + 1)} of ${total} landed.`,
    gated.permit.summary.observed,
  );
  return gated.configAfter;
}

async function setupAll(world: World): Promise<void> {
  let previous: Uint8Array | null = null;
  for (let step = 0; step < world.drafted.plan.transactions.length; step += 1) {
    previous = await oneSetup(world, step, previous);
  }
}

async function paid(world: World): Promise<void> {
  const result = await gatePay(spendDeps(world), {
    contact: world.contact,
    mint: USDC,
    amount: world.amounts.pay,
  });
  if (!result.ok) {
    say(`The payment was refused (${result.code}).`);
    throw new Error(result.code);
  }
  await postPermit(world, result.permit, await signWithDevice(world, result.permit), true);
  expectBalances(world.svm, result.permit.summary.observed);
  sayObserved('The payment landed.', result.permit.summary.observed);
}

function instructionOf(ix: BuildInstruction): TradeAsk['instructions']['swap'] {
  if (!isAddress(ix.programAddress)) throw new Error('invalid_input');
  return {
    programAddress: ix.programAddress,
    accounts: ix.accounts.map((account) => {
      if (!isAddress(account.address)) throw new Error('invalid_input');
      return {
        address: account.address,
        isSigner: account.isSigner,
        isWritable: account.isWritable,
      };
    }),
    data: ix.data,
  };
}

function askOf(build: Build, { from, to, amount }: Swap): TradeAsk {
  const tables: Record<string, Address[]> = {};
  for (const [at, held] of Object.entries(build.addressLookupTables)) {
    if (!isAddress(at)) throw new Error('invalid_input');
    tables[at] = held.filter(isAddress);
  }
  const { setup, swap, cleanup, other } = build.instructions;
  return {
    inputMint: from,
    outputMint: to,
    amount,
    minimum: build.output.minimum,
    instructions: {
      setup: setup.map(instructionOf),
      swap: instructionOf(swap),
      cleanup: cleanup === null ? null : instructionOf(cleanup),
      other: other.map(instructionOf),
    },
    addressLookupTables: tables,
  };
}

function quoteRequest(taker: Address, { from, to, amount }: Swap, exclude: readonly string[]) {
  return routeAsk(
    RouteRequest.parse({
      inputMint: from,
      outputMint: to,
      amount: amount.toString(),
      taker,
      ...(exclude.length === 0 ? {} : { exclude: [...exclude] }),
    }),
  );
}

async function quoted(
  client: JupiterClient,
  svm: LiteSVM,
  taker: Address,
  swap: Swap,
  exclude: readonly string[],
): Promise<Build> {
  for (let asked = 0; asked < QUOTES; asked += 1) {
    let build: Build;
    try {
      build = await client.build(quoteRequest(taker, swap, exclude));
    } catch (error) {
      if (!(error instanceof JupiterError)) throw error;
      say(`A quote was refused (${error.code}).`);
      continue;
    }
    if (await copyFromMainnet(svm, touchedOf(build))) return build;
    say('A quote used a program that had to be read first, so the next quote is a new one.');
  }
  throw new Error('quote_unavailable');
}

function jupiterClient(): JupiterClient {
  return createJupiterClient({
    transport: fetch,
    apiKey: process.env.JUPITER_API_KEY ?? '',
    clock: systemClock,
    limiter: createRateLimiter({ clock: systemClock }),
  });
}

async function priceOf(): Promise<SolUsdPrice> {
  const [feed, clock] = await readAccounts([address(PYTH_SOL_USD_ACCOUNT), address(CLOCK_SYSVAR)]);
  const encoded = (row: { owner: string; data: Uint8Array } | null | undefined) =>
    row === null || row === undefined
      ? null
      : { owner: row.owner, data: getBase64Decoder().decode(row.data) };
  const bytes = clock?.data;
  const slot =
    bytes === undefined || bytes.length < 8
      ? 0n
      : new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(0, true);
  const reading = readSolUsd({ feed: encoded(feed), clock: encoded(clock), contextSlot: slot });
  if (!reading.ok) throw new Error(reading.reason);
  return reading.price;
}

async function swapped(world: World, swap: Swap): Promise<void> {
  world.oracle.price = await priceOf();
  const client = jupiterClient();
  const taker = world.drafted.plan.accounts.wallet;
  const deps = spendDeps(world);
  let excluded: readonly string[] = [];
  let last = 'simulation_unavailable';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const build = await quoted(client, world.svm, taker, swap, excluded);
    rememberTables(build);
    const result = await gateTrade(deps, askOf(build, swap));
    if (result.ok) {
      await postPermit(world, result.permit, await signWithDevice(world, result.permit), true);
      expectBalances(world.svm, result.permit.summary.observed);
      sayObserved(
        `The swap landed over ${build.venues.join(', ')}.`,
        result.permit.summary.observed,
      );
      return;
    }
    last = result.code;
    if (result.code !== 'simulation_failed') break;
    const next = excludedNext(build.venues, excluded, attempt);
    if (next === null) break;
    excluded = next;
    say(`The swap's simulation failed. Asking again without ${next.join(', ')}.`);
  }
  say(`The swap was refused (${last}).`);
  throw new Error(last);
}

async function stopped(world: World): Promise<void> {
  const result = await gateStop(() => factsOf(world), { chain: world.chain, now: () => NOW });
  if (!result.ok) {
    say(`Stop was refused (${result.code}).`);
    throw new Error(result.code);
  }
  const signed = await signAllowance(mainSigning(world.main), result.permit, () =>
    Promise.resolve(result.permit),
  );
  if (!signed.ok) throw new Error(signed.failure);
  await postPermit(world, signed.value.permit, signed.value.bytes, false);
  expectBalances(world.svm, result.permit.summary.observed);
  sayObserved('Stop landed.', result.permit.summary.observed);
}

async function swept(world: World): Promise<void> {
  const held = accountAt(world.svm, world.device);
  const result = await gateSweep(
    {
      device: world.device,
      main: world.main.address,
      balance: held === null ? 0n : held.lamports,
      config: world.drafted.config,
    },
    { chain: world.chain, now: () => NOW },
  );
  if (!result.ok) {
    say(`The sweep was refused (${result.code}).`);
    throw new Error(result.code);
  }
  await postPermit(world, result.permit, await signWithDevice(world, result.permit), false);
  expectBalances(world.svm, result.permit.summary.observed);
  sayObserved('The fee float came home.', result.permit.summary.observed);
}

async function broughtHome(world: World): Promise<void> {
  const result = await gateMoveHome(
    () => factsOf(world),
    { unwrapSol: true, closeTokenAccounts: true },
    { chain: world.chain, now: () => NOW },
  );
  if (!result.ok) {
    say(`Move home was refused (${result.code}).`);
    throw new Error(result.code);
  }
  const signed = await signAllowance(mainSigning(world.main), result.permit, () =>
    Promise.resolve(result.permit),
  );
  if (!signed.ok) throw new Error(signed.failure);
  await postPermit(world, signed.value.permit, signed.value.bytes, false);
  expectBalances(world.svm, result.permit.summary.observed);
  sayObserved('Move home landed.', result.permit.summary.observed);
}

async function rehearsal(): Promise<void> {
  if (!keysPresent()) {
    throw new Error('HELIUS_API_KEY or JUPITER_API_KEY is not in the environment.');
  }
  const world = await prepared();
  await setupAll(world);
  await paid(world);
  await swapped(world, { from: WSOL, to: USDC, amount: world.amounts.swap });
  await swapped(world, { from: USDC, to: USDT, amount: DOLLAR });
  await swapped(world, { from: USDT, to: USDC, amount: DOLLAR });
  await stopped(world);
  await swept(world);
  await broughtHome(world);
  say(
    'Setup, the payment, the swaps, Stop, the fee float, and Move home all matched their simulations.',
  );
}

describe('the allowance on a copy of mainnet', () => {
  it('sets up, pays, swaps, stops, sweeps the float, and brings the money home', async () => {
    await rehearsal();
  });
});
