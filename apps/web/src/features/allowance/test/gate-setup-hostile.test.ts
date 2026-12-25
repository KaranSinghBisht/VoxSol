import {
  address,
  appendTransactionMessageInstruction,
  generateKeyPairSigner,
  getAddressEncoder,
  lamports,
  type Address,
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit';
import { discoverAllowances, readSwigLayout, SWIG_PROGRAM_ADDRESS } from '@voxsol/allowance';
import {
  ata,
  createSvm,
  DOLLAR,
  fundAta,
  setAllMints,
  SOL,
  tokenBalance,
  USDC,
  USDT,
} from '@voxsol/allowance/testing';
import { COMPUTE_BUDGET_PROGRAM } from '@voxsol/solana/check';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import type { ObservationRpc, RawAccount } from '@voxsol/solana/observe';
import type { LiteSVM } from 'litesvm';
import { describe, expect, it } from 'vitest';
import type { BookEntry } from '@/features/contacts/verify-book';
import { signAllowance } from '@/features/signing/sign-allowance';
import type { SigningDeps } from '@/features/signing/sign-steps';
import { signLikePrivy } from '@/features/signing/test/checked-send';
import { readBalances } from '../balances';
import { draftSetup, type DraftInput } from '../draft-setup';
import type { Persistence } from '../device/persistence';
import { followAllowance } from '../gate/follow';
import { gateMoveHome } from '../gate/exit';
import { allowanceJournal, type Journal } from '../gate/journal';
import { compileExit } from '../gate/finalize';
import { commitSetup, gateSetupStep, type SetupDeps, type SetupFacts } from '../gate/setup';
import { setupStaticCheck } from '../gate/setup-static';
import { submitAllowance } from '../gate/submit';
import { PASSKEY_COMPUTE, type GateCode } from '../gate/constants';
import { createLiteChain, createLiteObserve } from './litesvm-chain';
import { fakeDeviceKeyStore } from './fake-idb';
import { memoryDatabase, memoryLocks } from './memory';

const NOW = 5_000;
/** Swig's number for the instruction a role signs its spending with. */
const SIGN_V2 = 11;
const HANG = (): Promise<void> => new Promise(() => undefined);
const SOL_FEED = { price: 15_000_000_000n, conf: 15_000_000n, portfolio: 15_000_000_000n };
const BOTH = { unwrapSol: true, closeTokenAccounts: true };
const encoder = getAddressEncoder();

function persistence(): Persistence {
  return { persist: () => Promise.resolve(true), persisted: () => Promise.resolve(true) };
}

function signing(main: KeyPairSigner): SigningDeps {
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

function raw(svm: LiteSVM, at: Address): RawAccount | null {
  const account = svm.getAccount(at);
  if (!account.exists) return null;
  return {
    lamports: account.lamports,
    programOwner: account.programAddress,
    executable: account.executable,
    data: Uint8Array.from(account.data),
  };
}

async function contactsOf(count: number): Promise<BookEntry[]> {
  const entries: BookEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    const key = await generateKeyPairSigner();
    entries.push({ name: `Person ${String(index + 1)}`, address: key.address, setAside: null });
  }
  return entries;
}

interface World {
  readonly svm: LiteSVM;
  readonly main: KeyPairSigner;
  readonly plan: Extract<Awaited<ReturnType<typeof draftSetup>>, { ok: true }>;
  readonly chain: ReturnType<typeof createLiteChain>;
  readonly observe: ObservationRpc;
}

async function world(contacts: number): Promise<World> {
  const svm = createSvm();
  setAllMints(svm);
  const main = await generateKeyPairSigner();
  svm.airdrop(main.address, lamports(2n * SOL));
  await fundAta(svm, main.address, USDC, 10n * DOLLAR);
  await fundAta(svm, main.address, USDT, 10n * DOLLAR);
  const input: DraftInput = {
    userId: 'user-1',
    wallet: main.address,
    contacts: await contactsOf(contacts),
    amounts: { sol: 1_000_000n, usdc: 1_000_000n, usdt: 1_000_000n },
    quote: 90,
    sol: SOL_FEED,
    discovery: { ok: true, accounts: [], nextAbsent: { n: 0, config: main.address } },
    occupancy: [],
    started: [],
    recipient: () => Promise.resolve(null),
  };
  const plan = await draftSetup(input, { store: fakeDeviceKeyStore(), persistence: persistence() });
  if (!plan.ok) throw new Error(plan.code);
  return { svm, main, plan, chain: createLiteChain(svm), observe: createLiteObserve(svm) };
}

function depsOf(
  world: World,
  observe: ObservationRpc,
  pin: SetupDeps['pin'],
  journal?: Journal,
): SetupDeps {
  return {
    chain: world.chain,
    observe,
    now: () => NOW,
    journal: journal ?? allowanceJournal(() => memoryDatabase().factory),
    locks: memoryLocks(),
    userId: 'user-1',
    pin,
    delay: HANG,
    deviceAddress: () => Promise.resolve(world.plan.input.device),
  };
}

function livePin(svm: LiteSVM): SetupDeps['pin'] {
  return () => Promise.resolve({ ok: true, slot: svm.getClock().slot });
}

function factsOf(world: World, previous: Uint8Array | null): () => Promise<SetupFacts> {
  return () =>
    Promise.resolve({
      session: world.main.address,
      input: world.plan.input,
      config: world.plan.config,
      previousConfig: previous,
      n: world.plan.n,
    });
}

async function land(world: World, step: number, previous: Uint8Array | null): Promise<Uint8Array> {
  const deps = depsOf(world, world.observe, livePin(world.svm));
  const gated = await gateSetupStep(factsOf(world, previous), step, deps);
  expect(gated.ok, gated.ok ? '' : gated.code).toBe(true);
  if (!gated.ok) throw new Error(gated.code);
  const signed = await signAllowance(signing(world.main), gated.permit, () =>
    Promise.resolve(gated.permit),
  );
  if (!signed.ok) throw new Error(signed.failure);
  const sent = await submitAllowance({
    permit: signed.value.permit,
    signed: signed.value.bytes,
    userId: 'user-1',
    chain: world.chain,
    journal: deps.journal,
    delay: HANG,
    markStarted: () => Promise.resolve(true),
  });
  if (!sent.ok) throw new Error(sent.code);
  const followed = await followAllowance(world.chain, sent.sent, deps.journal, HANG);
  expect(followed.verdict).toBe('final');
  return gated.configAfter;
}

function editPost(
  base: ObservationRpc,
  at: Address,
  edit: (account: RawAccount) => RawAccount,
): ObservationRpc {
  return {
    getAccounts: (addresses) => base.getAccounts(addresses),
    simulate: async (wire, addresses, slot) => {
      const answer = await base.simulate(wire, addresses, slot);
      if (answer.accounts === null) return answer;
      const index = addresses.indexOf(at);
      const account = answer.accounts[index];
      if (account === null || account === undefined) return answer;
      const accounts = [...answer.accounts];
      accounts[index] = edit(account);
      return { ...answer, accounts };
    },
  };
}

/** The compute budget program's SetComputeUnitPrice. */
function priceData(microLamports: bigint): Uint8Array {
  const data = new Uint8Array(9);
  data[0] = 3;
  new DataView(data.buffer).setBigUint64(1, microLamports, true);
  return data;
}

function readU16(data: Uint8Array, offset: number): number {
  return (data[offset] ?? 0) + ((data[offset + 1] ?? 0) << 8);
}

function readU32(data: Uint8Array, offset: number): number {
  let value = 0;
  for (let index = 0; index < 4; index += 1) value += (data[offset + index] ?? 0) << (8 * index);
  return value >>> 0;
}

function readU64(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let index = 0; index < 8; index += 1) {
    value += BigInt(data[offset + index] ?? 0) << (8n * BigInt(index));
  }
  return value;
}

function writeU64(data: Uint8Array, offset: number, value: bigint): void {
  let rest = value;
  for (let index = 0; index < 8; index += 1) {
    data[offset + index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
}

function walkActions(
  data: Uint8Array,
  start: number,
  end: number,
  authorityLength: number,
  visit: (perm: number, body: number) => boolean,
): boolean {
  const actionsStart = start + 16 + authorityLength;
  let cursor = actionsStart;
  while (cursor + 8 <= end) {
    const boundary = readU32(data, cursor + 4);
    if (visit(readU16(data, cursor), cursor + 8)) return true;
    const next = actionsStart + boundary;
    if (next <= cursor) return false;
    cursor = next;
  }
  return false;
}

function patchAction(data: Uint8Array, perm: number, edit: (body: number) => void): void {
  const layout = readSwigLayout(data);
  for (const role of layout.roles) {
    if (role.id === 0) continue;
    const patched = walkActions(data, role.start, role.end, role.authorityLength, (found, body) => {
      if (found !== perm) return false;
      edit(body);
      return true;
    });
    if (patched) return;
  }
  throw new Error(`no permission ${String(perm)}`);
}

async function expectCode(
  world: World,
  step: number,
  previous: Uint8Array | null,
  observe: ObservationRpc,
  pin: SetupDeps['pin'],
  code: GateCode,
): Promise<void> {
  const gated = await gateSetupStep(factsOf(world, previous), step, depsOf(world, observe, pin));
  expect(gated.ok ? null : gated.code).toBe(code);
}

describe('a setup the simulation does not match', () => {
  it('refuses a trade cap above the one that was sized', async () => {
    const built = await world(0);
    const previous = await land(built, 0, null);
    await expectCode(
      built,
      1,
      previous,
      editPost(built.observe, built.plan.config, (account) => {
        const data = Uint8Array.from(account.data);
        patchAction(data, 5, (body) => {
          writeU64(data, body + 32, readU64(data, body + 32) + 1n);
        });
        return { ...account, data };
      }),
      livePin(built.svm),
      'total_above_preset',
    );
  });

  it('refuses a role whose key is not the device', async () => {
    const built = await world(0);
    const previous = await land(built, 0, null);
    const stranger = await generateKeyPairSigner();
    await expectCode(
      built,
      1,
      previous,
      editPost(built.observe, built.plan.config, (account) => {
        const data = Uint8Array.from(account.data);
        const role = readSwigLayout(data).roles.find((item) => item.id !== 0);
        if (role === undefined) throw new Error('no spend role');
        data.set(encoder.encode(stranger.address), role.start + 16);
        return { ...account, data };
      }),
      livePin(built.svm),
      'device_key',
    );
  });

  it('refuses a role for a program setup did not name', async () => {
    const built = await world(0);
    const previous = await land(built, 0, null);
    await expectCode(
      built,
      1,
      previous,
      editPost(built.observe, built.plan.config, (account) => {
        const data = Uint8Array.from(account.data);
        patchAction(data, 3, (body) => {
          const byte = data[body] ?? 0;
          data[body] = byte === 0 ? 1 : 0;
        });
        return { ...account, data };
      }),
      livePin(built.svm),
      'unexpected_role',
    );
  });

  it('refuses a contact swapped for another wallet', async () => {
    const built = await world(3);
    let previous: Uint8Array | null = null;
    previous = await land(built, 0, previous);
    previous = await land(built, 1, previous);
    const stranger = await generateKeyPairSigner();
    await expectCode(
      built,
      2,
      previous,
      editPost(built.observe, built.plan.config, (account) => {
        const data = Uint8Array.from(account.data);
        patchAction(data, 19, (body) => {
          data.set(encoder.encode(stranger.address), body + 32);
        });
        return { ...account, data };
      }),
      livePin(built.svm),
      'unexpected_contact',
    );
  });

  it('refuses a rent claimer that is not the session', async () => {
    const built = await world(0);
    const stranger = await generateKeyPairSigner();
    await expectCode(
      built,
      0,
      null,
      editPost(built.observe, built.plan.config, (account) => {
        const data = Uint8Array.from(account.data);
        data.set(encoder.encode(stranger.address), readSwigLayout(data).tailStart + 8);
        return { ...account, data };
      }),
      livePin(built.svm),
      'rent_claimer',
    );
  });

  it('refuses funding one lamport over the simulated loss', async () => {
    const built = await world(0);
    await expectCode(
      built,
      0,
      null,
      editPost(built.observe, built.main.address, (account) => ({
        ...account,
        lamports: account.lamports - 1n,
      })),
      livePin(built.svm),
      'fee_too_high',
    );
  });

  it('refuses an instruction for a program setup may not name', async () => {
    const built = await world(0);
    const extra: Instruction = {
      programAddress: address('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'),
      accounts: [],
      data: new Uint8Array([1]),
    };
    const first = built.plan.plan.transactions[0];
    if (first === undefined) throw new Error('no transaction');
    const gated = await commitSetup({
      facts: {
        session: built.main.address,
        input: built.plan.input,
        config: built.plan.config,
        previousConfig: null,
        n: built.plan.n,
      },
      planned: {
        ...first,
        message: appendTransactionMessageInstruction(extra, first.message),
      },
      step: 0,
      roles: { trade: false, pay: false },
      continues: true,
      preset: built.plan.plan.preset,
      wallet: built.plan.plan.accounts.wallet,
      deps: depsOf(built, built.observe, livePin(built.svm)),
      nowMs: NOW,
    });
    expect(gated.ok ? null : gated.code).toBe('program_not_allowed');
  });

  it('refuses the second step when the first never landed', async () => {
    const built = await world(0);
    let simulated = false;
    const observe: ObservationRpc = {
      getAccounts: (addresses) => built.observe.getAccounts(addresses),
      simulate: (wire, addresses, slot) => {
        simulated = true;
        return built.observe.simulate(wire, addresses, slot);
      },
    };
    await expectCode(built, 1, null, observe, livePin(built.svm), 'step_not_landed');
    expect(simulated).toBe(false);
  });

  it('refuses a pin that does not match, and one older than the snapshot', async () => {
    const built = await world(0);
    await expectCode(
      built,
      0,
      null,
      built.observe,
      () => Promise.resolve({ ok: false, problem: 'pin_mismatch' }),
      'pin_mismatch',
    );
    const ahead: ObservationRpc = {
      getAccounts: async (addresses) => {
        const snapshot = await built.observe.getAccounts(addresses);
        return { ...snapshot, slot: snapshot.slot + 5n };
      },
      simulate: (wire, addresses, slot) => built.observe.simulate(wire, addresses, slot),
    };
    await expectCode(built, 0, null, ahead, livePin(built.svm), 'pin_mismatch');
  });

  it('refuses when the journal cannot be read, before it simulates', async () => {
    const built = await world(0);
    let simulated = false;
    const observe: ObservationRpc = {
      getAccounts: (addresses) => built.observe.getAccounts(addresses),
      simulate: (wire, addresses, slot) => {
        simulated = true;
        return built.observe.simulate(wire, addresses, slot);
      },
    };
    const journal: Journal = {
      get: () => Promise.reject(new Error('closed')),
      put: () => Promise.resolve(),
      remove: () => Promise.resolve(false),
    };
    const gated = await gateSetupStep(
      factsOf(built, null),
      0,
      depsOf(built, observe, livePin(built.svm), journal),
    );
    expect(gated.ok ? null : gated.code).toBe('journal_failed');
    expect(simulated).toBe(false);
  });

  it('refuses while a signature is still in the journal', async () => {
    const built = await world(0);
    const journal: Journal = {
      get: () => Promise.resolve({ status: 'ok', entries: [] }),
      put: () => Promise.resolve(),
      remove: () => Promise.resolve(false),
    };
    const gated = await gateSetupStep(
      factsOf(built, null),
      0,
      depsOf(built, built.observe, livePin(built.svm), journal),
    );
    expect(gated.ok ? null : gated.code).toBe('unresolved_journal');
  });

  it('brings the money home after a later step is refused', async () => {
    const built = await world(0);
    const previous = await land(built, 0, null);
    const refused = await gateSetupStep(
      factsOf(built, previous),
      1,
      depsOf(built, built.observe, () => Promise.resolve({ ok: false, problem: 'pin_mismatch' })),
    );
    expect(refused.ok ? null : refused.code).toBe('pin_mismatch');
    const read = async () => {
      const accounts = (addresses: readonly Address[]) =>
        Promise.resolve({
          slot: built.svm.getClock().slot,
          accounts: addresses.map((at) => raw(built.svm, at)),
        });
      const discovery = await discoverAllowances(built.main.address, accounts);
      if (!discovery.ok) throw new Error('scan failed');
      const found = discovery.accounts.find((item) => item.kind === 'ours');
      if (found === undefined) throw new Error('not ours');
      const balances = await readBalances(found.config, built.main.address, {
        account: (at) => Promise.resolve(raw(built.svm, at)),
        accounts,
        rentExemption: (length) =>
          Promise.resolve(built.svm.minimumBalanceForRentExemption(BigInt(length))),
      });
      if (!balances.ok) throw new Error('balances');
      return { account: found, balances: balances.balances, session: built.main.address };
    };
    const home = await gateMoveHome(read, BOTH, { chain: built.chain, now: () => NOW });
    expect(home.ok, home.ok ? '' : home.code).toBe(true);
    if (!home.ok) throw new Error(home.code);
    const signed = await signAllowance(signing(built.main), home.permit, () =>
      Promise.resolve(home.permit),
    );
    if (!signed.ok) throw new Error(signed.failure);
    const journal = allowanceJournal(() => memoryDatabase().factory);
    const sent = await submitAllowance({
      permit: signed.value.permit,
      signed: signed.value.bytes,
      userId: 'user-1',
      chain: built.chain,
      journal,
      delay: HANG,
    });
    expect(sent.ok, sent.ok ? '' : sent.code).toBe(true);
    const held = tokenBalance(built.svm, await ata(built.main.address, USDC));
    expect(held).toBe(10n * DOLLAR);
  });
});

describe('a setup transaction before it is simulated', () => {
  it('is refused when it is signed already, paid or signed by anyone else, or never calls Swig', async () => {
    const built = await world(0);
    const [first] = built.plan.plan.transactions;
    if (first === undefined) throw new Error('no transaction');
    const compiled = await compileExit(first, built.chain);
    if (!compiled.ok) throw new Error(compiled.code);
    const tx = compiled.value.decoded;
    const codeOf = (edit: Partial<DecodedTransaction>) => {
      const checked = setupStaticCheck({ ...tx, ...edit }, built.main.address);
      return checked.ok ? null : checked.code;
    };
    const stranger = (await generateKeyPairSigner()).address;
    const other = { address: stranger, signed: false, writable: true };
    expect(codeOf({})).toBeNull();
    expect(codeOf({ signers: tx.signers.map((each) => ({ ...each, signed: true })) })).toBe(
      'signature_present',
    );
    expect(codeOf({ signers: [...tx.signers, other] })).toBe('extra_signer');
    expect(codeOf({ signers: [other] })).toBe('extra_signer');
    expect(codeOf({ feePayer: stranger })).toBe('fee_payer');
    const others = tx.instructions.filter((each) => each.programAddress !== SWIG_PROGRAM_ADDRESS);
    expect(codeOf({ instructions: others })).toBe('malformed_transaction');
    // One lamport more priority fee than the setup's sheet showed.
    const dearer = tx.instructions.map((each) =>
      each.programAddress === COMPUTE_BUDGET_PROGRAM && each.data[0] === 3
        ? { ...each, data: priceData(PASSKEY_COMPUTE.unitPrice + 5n) }
        : each,
    );
    expect(codeOf({ instructions: dearer })).toBe('fee_too_high');
    // Swig's SignV2 is the AI key spending: no setup has a use for it.
    const swig = tx.instructions.find((each) => each.programAddress === SWIG_PROGRAM_ADDRESS);
    if (swig === undefined) throw new Error('no Swig instruction');
    const spending = { ...swig, data: Uint8Array.of(SIGN_V2, 0, 0, 0, 0, 0, 0, 0) };
    expect(codeOf({ instructions: [...tx.instructions, spending] })).toBe('malformed_transaction');
  });
});

describe('a setup for another wallet than the one signed in', () => {
  it('is refused before anything is compiled', async () => {
    const built = await world(0);
    const session = (await generateKeyPairSigner()).address;
    const read = async () => ({ ...(await factsOf(built, null)()), session });
    const gated = await gateSetupStep(read, 0, depsOf(built, built.observe, livePin(built.svm)));
    expect(gated.ok ? null : gated.code).toBe('fee_payer');
  });
});

describe('commitSetup on its own', () => {
  it('refuses a dirty journal or a held lock before it compiles', async () => {
    const built = await world(0);
    const first = built.plan.plan.transactions[0];
    if (first === undefined) throw new Error('no transaction');
    const db = memoryDatabase();
    const journal = allowanceJournal(() => db.factory);
    await journal.put({
      userId: 'user-1',
      operation: 'setup',
      config: built.plan.config,
      signature: 'sig-setup',
      signedWire: new Uint8Array([1]),
      lastValidBlockHeight: 1n,
      committedAtMs: 0,
    });
    let compiled = false;
    const chain = {
      ...built.chain,
      getLatestBlockhash: () => {
        compiled = true;
        return built.chain.getLatestBlockhash();
      },
    };
    const base = {
      facts: {
        session: built.main.address,
        input: built.plan.input,
        config: built.plan.config,
        previousConfig: null,
        n: built.plan.n,
      },
      planned: first,
      step: 0,
      roles: { trade: false, pay: false },
      continues: true,
      preset: built.plan.plan.preset,
      wallet: built.plan.plan.accounts.wallet,
      nowMs: NOW,
    };
    const dirty = await commitSetup({
      ...base,
      deps: { ...depsOf(built, built.observe, livePin(built.svm)), chain, journal },
    });
    expect(dirty).toEqual({ ok: false, code: 'unresolved_journal' });
    expect(compiled).toBe(false);
    const locks = memoryLocks();
    let release: () => void = () => undefined;
    const held = locks.request('voxsol-allowance:user-1', { mode: 'exclusive' }, () => {
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    await Promise.resolve();
    const busy = await commitSetup({
      ...base,
      deps: { ...depsOf(built, built.observe, livePin(built.svm)), chain, locks },
    });
    expect(busy).toEqual({ ok: false, code: 'busy' });
    expect(compiled).toBe(false);
    release();
    await held;
  });
});
