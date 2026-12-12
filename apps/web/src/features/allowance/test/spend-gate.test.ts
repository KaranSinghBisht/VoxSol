import {
  getAddressDecoder,
  getAddressEncoder,
  getBase64Decoder,
  signBytes,
  type Address,
  type KeyPairSigner,
} from '@solana/kit';
import {
  findAllowanceTokenAccount,
  Permission,
  planPay,
  readAllowance,
  type AllowancePreset,
} from '@voxsol/allowance';
import {
  DOLLAR,
  setTokenAccount,
  setUpBeta,
  tokenBalance,
  USDC,
  USDT,
  WSOL,
  type Beta,
} from '@voxsol/allowance/testing';
import type { RawAccount, SimulationAnswer } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { readBalances } from '../balances';
import type { DeviceKeySigner } from '../device/status';
import {
  allowanceJournal,
  gatePay,
  gateTrade,
  journalAllows,
  sameSpend,
  submitSpend,
  type SpendDeps,
  type SpendResult,
  type TradeAsk,
} from '../gate';
import { compileExit } from '../gate/finalize';
import type { SpendLoaded } from '../gate/spend-types';
import { DEVICE_COMPUTE } from '../spend/constants';
import {
  actionU64,
  patchActionU64,
} from '../../../../../../packages/allowance/test/harness/config-bytes';
import { signDevice } from '@/features/signing/sign-device';
import { addForeignRole } from './exit-world';
import { memoryDatabase, memoryLocks } from './memory';
import { accountAt, spendChainOf, type SpendLite } from './spend-chain';
import { routeInstruction } from './spend-route';

const NOW = 1_700_000_000_000;
const OTHER = getAddressDecoder().decode(new Uint8Array(32).fill(7));
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' as Address;

async function loadSpend(beta: Beta): Promise<SpendLoaded> {
  const config = beta.plan.accounts.config;
  const account = accountAt(beta.svm, config);
  const device = accountAt(beta.svm, beta.device.address);
  if (account === null || device === null) throw new Error('allowance missing');
  const slot = beta.svm.getClock().slot;
  const balances = await readBalances(config, beta.main.address, {
    account: (at) => Promise.resolve(accountAt(beta.svm, at)),
    accounts: (addresses) =>
      Promise.resolve({
        slot: beta.svm.getClock().slot,
        accounts: addresses.map((at) => accountAt(beta.svm, at)),
      }),
    rentExemption: (length) =>
      Promise.resolve(beta.svm.minimumBalanceForRentExemption(BigInt(length))),
  });
  if (!balances.ok) throw new Error('balances');
  return {
    config,
    bytes: account.data,
    slot,
    view: readAllowance(account.data, slot),
    balances: balances.balances,
    pin: { ok: true, slot },
    preset: beta.plan.preset,
    feeLamports: device.lamports,
    device: beta.device.address,
    session: beta.main.address,
  };
}

function opened(beta: Beta, load: () => Promise<SpendLoaded | null> = () => loadSpend(beta)) {
  const chain = spendChainOf(beta.svm);
  const journal = allowanceJournal(() => memoryDatabase().factory);
  const deps: SpendDeps = { userId: 'user', journal, now: () => NOW, chain, load };
  return { chain, journal, deps };
}

function payAsk(beta: Beta, amount: bigint) {
  const contact = beta.contacts[0];
  if (contact === undefined) throw new Error('no contact');
  return { contact: contact.owner.address, mint: USDC, amount, at: contact.usdc };
}

function expectCode(result: SpendResult, code: string, chain: SpendLite, simulates: number) {
  expect(result.ok, chain.lastFailure()).toBe(false);
  if (result.ok) return;
  expect(result.code, chain.lastFailure()).toBe(code);
  expect(chain.simulates(), chain.lastFailure()).toBe(simulates);
}

function deviceSigner(device: KeyPairSigner): DeviceKeySigner {
  return {
    address: device.address,
    signTransactions: (transactions) =>
      Promise.all(
        transactions.map(async (transaction) => ({
          [device.address]: await signBytes(device.keyPair.privateKey, transaction.messageBytes),
        })),
      ),
  };
}

function amountOf(account: RawAccount): bigint {
  return new DataView(
    account.data.buffer,
    account.data.byteOffset,
    account.data.byteLength,
  ).getBigUint64(64, true);
}

function withAmount(account: RawAccount, amount: bigint, lamports = account.lamports): RawAccount {
  const data = Uint8Array.from(account.data);
  new DataView(data.buffer).setBigUint64(64, amount, true);
  return { ...account, data, lamports };
}

function withOwner(account: RawAccount, owner: Address): RawAccount {
  const data = Uint8Array.from(account.data);
  data.set(getAddressEncoder().encode(owner), 32);
  return { ...account, data };
}

function moved(
  svm: Beta['svm'],
  deltas: readonly { readonly at: Address; readonly tokens: bigint; readonly lamports?: bigint }[],
): (addresses: readonly Address[]) => SimulationAnswer {
  return (addresses) => ({
    failed: false,
    accounts: addresses.map((at) => {
      const account = accountAt(svm, at);
      const delta = deltas.find((item) => item.at === at);
      if (account === null || delta === undefined) return account;
      const lamports = account.lamports + (delta.lamports ?? 0n);
      return withAmount(account, amountOf(account) + delta.tokens, lamports);
    }),
    fee: null,
    preBalances: null,
    preTokenBalances: null,
    loadedAddresses: null,
  });
}

async function tradeAsk(beta: Beta, minimum: bigint, destination?: Address): Promise<TradeAsk> {
  const wallet = beta.plan.accounts.wallet;
  const source = await findAllowanceTokenAccount(wallet, USDC);
  const output = destination ?? (await findAllowanceTokenAccount(wallet, USDT));
  const amount = DOLLAR;
  return {
    inputMint: USDC,
    outputMint: USDT,
    amount,
    minimum,
    instructions: {
      setup: [],
      swap: routeInstruction({
        wallet,
        source,
        destination: output,
        sourceMint: USDC,
        destinationMint: USDT,
        inAmount: amount,
        quotedOutAmount: DOLLAR,
      }),
      cleanup: null,
      other: [],
    },
    addressLookupTables: {},
  };
}

describe('paying from the allowance', () => {
  it('pays a contact on the real program', async () => {
    const beta = await setUpBeta();
    const { chain, journal, deps } = opened(beta);
    const ask = payAsk(beta, DOLLAR);
    const first = await gatePay(deps, ask);
    expect(first.ok, chain.lastFailure()).toBe(true);
    if (!first.ok) return;
    const signed = await signDevice(
      deviceSigner(beta.device),
      first.permit,
      async () => {
        const again = await gatePay(deps, ask);
        if (!again.ok || !sameSpend(again.permit.summary, first.permit.summary)) return null;
        return again.permit;
      },
      deps.now,
    );
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;
    const sent = await submitSpend(memoryLocks(), {
      permit: signed.value.permit,
      signed: signed.value.bytes,
      userId: 'user',
      chain,
      journal,
      deviceAddress: () => Promise.resolve(signed.value.permit.summary.signer),
    });
    expect(sent.ok, chain.lastFailure()).toBe(true);
    expect(tokenBalance(beta.svm, ask.at)).toBe(DOLLAR);
  });

  it('refuses a person who is not one of the three', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta);
    const result = await gatePay(deps, { contact: OTHER, mint: USDC, amount: DOLLAR });
    expectCode(result, 'not_a_contact', chain, 0);
  });

  it('refuses a token the pay role does not cover', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta);
    const ask = payAsk(beta, DOLLAR);
    const result = await gatePay(deps, { ...ask, mint: WSOL });
    expectCode(result, 'token_not_covered', chain, 0);
  });

  it('refuses one unit over what is left today', async () => {
    const beta = await setUpBeta();
    const loaded = await loadSpend(beta);
    const ask = payAsk(beta, 1n);
    const contact = loaded.view.roles
      .flatMap((role) => role.contacts)
      .find((row) => row.destination === ask.at);
    if (contact === undefined) throw new Error('contact missing');
    const amount = contact.window.available + 1n;
    const { chain, deps } = opened(beta);
    const result = await gatePay(deps, { ...ask, amount });
    expectCode(result, 'over_today', chain, 0);
  });

  it('refuses more than the allowance holds', async () => {
    const beta = await setUpBeta();
    const ask = payAsk(beta, 1_000n);
    const source = await findAllowanceTokenAccount(beta.plan.accounts.wallet, USDC);
    setTokenAccount(beta.svm, source, USDC, beta.plan.accounts.wallet, 1n);
    const { chain, deps } = opened(beta);
    const result = await gatePay(deps, ask);
    expectCode(result, 'more_than_held', chain, 0);
  });

  it('refuses a payee account that is not there', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta);
    const ask = payAsk(beta, DOLLAR);
    const real = chain.getAccounts.bind(chain);
    chain.getAccounts = (addresses) =>
      addresses.length === 1 && addresses[0] === ask.at
        ? Promise.resolve({ slot: beta.svm.getClock().slot, accounts: [null] })
        : real(addresses);
    const result = await gatePay(deps, ask);
    expectCode(result, 'payee_no_account', chain, 0);
  });

  it('refuses a payee account owned by someone else', async () => {
    const beta = await setUpBeta();
    const ask = payAsk(beta, DOLLAR);
    setTokenAccount(beta.svm, ask.at, USDC, OTHER, 0n);
    const { chain, deps } = opened(beta);
    const result = await gatePay(deps, ask);
    expectCode(result, 'payee_owner', chain, 0);
  });

  it('refuses a payee account for another mint', async () => {
    const beta = await setUpBeta();
    const ask = payAsk(beta, DOLLAR);
    setTokenAccount(beta.svm, ask.at, USDT, ask.contact, 0n);
    const { chain, deps } = opened(beta);
    const result = await gatePay(deps, ask);
    expectCode(result, 'payee_mint', chain, 0);
  });

  it('refuses a payee account on another program', async () => {
    const beta = await setUpBeta();
    const ask = payAsk(beta, DOLLAR);
    const existing = beta.svm.getAccount(ask.at);
    if (!existing.exists) throw new Error('payee missing');
    beta.svm.setAccount({
      address: ask.at,
      programAddress: TOKEN_2022,
      data: new Uint8Array(existing.data),
      executable: false,
      lamports: existing.lamports,
      space: BigInt(existing.data.length),
    });
    const { chain, deps } = opened(beta);
    const result = await gatePay(deps, ask);
    expectCode(result, 'payee_program', chain, 0);
  });

  it('refuses a simulation that moves another amount', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta);
    const ask = payAsk(beta, DOLLAR);
    const source = await findAllowanceTokenAccount(beta.plan.accounts.wallet, USDC);
    chain.setCraft(moved(beta.svm, [{ at: source, tokens: -(DOLLAR + 1n) }]));
    const result = await gatePay(deps, ask);
    expectCode(result, 'wrong_amount', chain, 1);
  });

  it('refuses when the fee money is low', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta, async () => ({
      ...(await loadSpend(beta)),
      feeLamports: 0n,
    }));
    const result = await gatePay(deps, payAsk(beta, DOLLAR));
    expectCode(result, 'fee_low', chain, 0);
  });

  it('a pin mismatch stops it', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta, async () => ({
      ...(await loadSpend(beta)),
      pin: { ok: false, problem: 'pin_mismatch' },
    }));
    const result = await gatePay(deps, payAsk(beta, DOLLAR));
    expectCode(result, 'pin_mismatch', chain, 0);
  });

  it('a different user stops it', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta, async () => {
      const loaded = await loadSpend(beta);
      return { ...loaded, preset: { ...loaded.preset, main: OTHER } };
    });
    const result = await gatePay(deps, payAsk(beta, DOLLAR));
    expectCode(result, 'root_key', chain, 0);
  });

  it('another device key stops it', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta, async () => {
      const loaded = await loadSpend(beta);
      return { ...loaded, preset: { ...loaded.preset, device: OTHER } };
    });
    const result = await gatePay(deps, payAsk(beta, DOLLAR));
    expectCode(result, 'device_key', chain, 0);
  });

  it('a raised cap in the account stops it', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta, async () => {
      const loaded = await loadSpend(beta);
      const pay = loaded.preset.pay;
      const totals = pay?.totals;
      const first = totals?.[0];
      if (pay === null || totals === undefined || first === undefined) throw new Error('no total');
      const preset: AllowancePreset = {
        ...loaded.preset,
        pay: {
          ...pay,
          totals: [{ mint: first.mint, total: first.total - 1n }, ...totals.slice(1)],
        },
      };
      return { ...loaded, preset };
    });
    const result = await gatePay(deps, payAsk(beta, DOLLAR));
    expectCode(result, 'total_above_preset', chain, 0);
  });

  it('a second role stops it', async () => {
    const beta = await setUpBeta();
    await addForeignRole({
      svm: beta.svm,
      main: beta.main,
      config: beta.plan.accounts.config,
      wallet: beta.plan.accounts.wallet,
    });
    const { chain, deps } = opened(beta);
    const result = await gatePay(deps, payAsk(beta, DOLLAR));
    expectCode(result, 'unexpected_role', chain, 0);
  });

  it('a role a caller names stops it', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta);
    const result = await gatePay(deps, { ...payAsk(beta, DOLLAR), claimedRole: 99 });
    expectCode(result, 'wrong_role', chain, 0);
  });

  it('a stop in another tab stops it, and an exit stays reachable', async () => {
    const beta = await setUpBeta();
    const { chain, journal, deps } = opened(beta);
    await journal.put({
      userId: 'user',
      operation: 'stop',
      config: beta.plan.accounts.config,
      signature: 'stop-sig',
      signedWire: new Uint8Array([1, 2, 3, 4]),
      lastValidBlockHeight: 100n,
      committedAtMs: 1,
    });
    const result = await gatePay(deps, payAsk(beta, DOLLAR));
    expectCode(result, 'unresolved_journal', chain, 0);
    expect((await journalAllows(journal, 'user', 'stop')).ok).toBe(true);
    expect((await journalAllows(journal, 'user', 'move_home')).ok).toBe(true);
  });

  it('refuses when simulation changes who owns the payee account', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta);
    const ask = payAsk(beta, DOLLAR);
    const source = await findAllowanceTokenAccount(beta.plan.accounts.wallet, USDC);
    const craft = moved(beta.svm, [
      { at: source, tokens: -DOLLAR },
      { at: ask.at, tokens: DOLLAR },
    ]);
    chain.setCraft((addresses) => {
      const answer = craft(addresses);
      if (answer.accounts === null) return answer;
      return {
        ...answer,
        accounts: answer.accounts.map((account, index) =>
          account !== null && addresses[index] === ask.at ? withOwner(account, OTHER) : account,
        ),
      };
    });
    const result = await gatePay(deps, ask);
    expectCode(result, 'payee_changed', chain, 1);
  });
});

describe('swapping from the allowance', () => {
  it('mints a permit when the route and the rate agree', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta);
    const wallet = beta.plan.accounts.wallet;
    const source = await findAllowanceTokenAccount(wallet, USDC);
    const output = await findAllowanceTokenAccount(wallet, USDT);
    chain.setCraft(
      moved(beta.svm, [
        { at: source, tokens: -DOLLAR },
        { at: output, tokens: DOLLAR },
      ]),
    );
    const result = await gateTrade(deps, await tradeAsk(beta, DOLLAR));
    expect(result.ok, chain.lastFailure()).toBe(true);
    if (!result.ok) return;
    expect(result.permit.summary.spend?.minimum).toBe(DOLLAR);
  });

  it('does not land a route on the stand-in at Jupiter address', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta);
    const result = await gateTrade(deps, await tradeAsk(beta, DOLLAR));
    expectCode(result, 'simulation_failed', chain, 1);
    expect(chain.lastFailure().length).toBeGreaterThan(0);
  });

  it('refuses a route that pays somebody else', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta);
    const result = await gateTrade(deps, await tradeAsk(beta, DOLLAR, OTHER));
    expectCode(result, 'wrong_recipient', chain, 0);
  });

  it('refuses a minimum below the oracle bound', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta);
    const wallet = beta.plan.accounts.wallet;
    const source = await findAllowanceTokenAccount(wallet, WSOL);
    const output = await findAllowanceTokenAccount(wallet, USDC);
    const amount = 10_000_000n;
    chain.setCraft(
      moved(beta.svm, [
        { at: source, tokens: -amount, lamports: -amount },
        { at: output, tokens: 1_500_000n },
      ]),
    );
    const ask = await tradeAsk(beta, DOLLAR);
    const result = await gateTrade(deps, {
      ...ask,
      inputMint: WSOL,
      outputMint: USDC,
      amount,
      minimum: 1n,
      instructions: {
        ...ask.instructions,
        swap: routeInstruction({
          wallet,
          source,
          destination: output,
          sourceMint: WSOL,
          destinationMint: USDC,
          inAmount: amount,
          quotedOutAmount: 1_500_000n,
        }),
      },
    });
    expectCode(result, 'rate_bound', chain, 1);
  });

  it('refuses a sol swap when the oracle cannot be read', async () => {
    const beta = await setUpBeta();
    const { chain, deps } = opened(beta);
    const wallet = beta.plan.accounts.wallet;
    const source = await findAllowanceTokenAccount(wallet, WSOL);
    const output = await findAllowanceTokenAccount(wallet, USDC);
    const amount = 10_000_000n;
    chain.setOracle(null);
    chain.setCraft(
      moved(beta.svm, [
        { at: source, tokens: -amount, lamports: -amount },
        { at: output, tokens: 1_500_000n },
      ]),
    );
    const result = await gateTrade(deps, {
      ...(await tradeAsk(beta, 1_480_000n)),
      inputMint: WSOL,
      outputMint: USDC,
      amount,
      minimum: 1_480_000n,
      instructions: {
        setup: [],
        swap: routeInstruction({
          wallet,
          source,
          destination: output,
          sourceMint: WSOL,
          destinationMint: USDC,
          inAmount: amount,
          quotedOutAmount: 1_500_000n,
        }),
        cleanup: null,
        other: [],
      },
      addressLookupTables: {},
    });
    expectCode(result, 'oracle_needed', chain, 1);
  });
});

it('refuses a simulation whose lookup tables are not the route', async () => {
  const beta = await setUpBeta();
  const { chain, deps } = opened(beta);
  const wallet = beta.plan.accounts.wallet;
  const source = await findAllowanceTokenAccount(wallet, USDC);
  const output = await findAllowanceTokenAccount(wallet, USDT);
  const craft = moved(beta.svm, [
    { at: source, tokens: -DOLLAR },
    { at: output, tokens: DOLLAR },
  ]);
  chain.setCraft((addresses) => ({
    ...craft(addresses),
    loadedAddresses: { writable: [OTHER], readonly: [] },
  }));
  const result = await gateTrade(deps, await tradeAsk(beta, DOLLAR));
  expectCode(result, 'lookup_table_mismatch', chain, 1);
});

it('refuses a swap one unit over today', async () => {
  const beta = await setUpBeta();
  const loaded = await loadSpend(beta);
  const token = loaded.view.roles
    .flatMap((role) => role.tokens)
    .find((row) => row.mint === USDC && row.window !== null);
  if (token?.window === undefined || token.window === null) throw new Error('no trade window');
  const { chain, deps } = opened(beta);
  const ask = await tradeAsk(beta, 1n);
  const result = await gateTrade(deps, {
    ...ask,
    amount: token.window.available + 1n,
    minimum: 1n,
  });
  expectCode(result, 'over_today', chain, 0);
});

it('a raised trade cap stops it', async () => {
  const beta = await setUpBeta();
  const { chain, deps } = opened(beta, async () => {
    const loaded = await loadSpend(beta);
    const first = loaded.preset.trade.caps[0];
    if (first === undefined) throw new Error('no cap');
    return {
      ...loaded,
      preset: {
        ...loaded.preset,
        trade: {
          ...loaded.preset.trade,
          caps: [{ ...first, total: first.total - 1n }, ...loaded.preset.trade.caps.slice(1)],
        },
      },
    };
  });
  const result = await gateTrade(deps, await tradeAsk(beta, DOLLAR));
  expectCode(result, 'total_above_preset', chain, 0);
});

it('another device key stops a swap', async () => {
  const beta = await setUpBeta();
  const { chain, deps } = opened(beta, async () => {
    const loaded = await loadSpend(beta);
    return { ...loaded, preset: { ...loaded.preset, device: OTHER } };
  });
  const result = await gateTrade(deps, await tradeAsk(beta, DOLLAR));
  expectCode(result, 'device_key', chain, 0);
});

describe('submitting a spend', () => {
  it('holds the lock so a second tab is told it is busy', async () => {
    const beta = await setUpBeta();
    const { chain, journal, deps } = opened(beta);
    const first = await gatePay(deps, payAsk(beta, DOLLAR));
    expect(first.ok, chain.lastFailure()).toBe(true);
    if (!first.ok) return;
    const input = {
      permit: first.permit,
      signed: new Uint8Array(64),
      userId: 'user',
      chain,
      journal,
      deviceAddress: () => Promise.resolve(first.permit.summary.signer),
    };
    const locks = memoryLocks();
    const [left, right] = await Promise.all([submitSpend(locks, input), submitSpend(locks, input)]);
    const codes = [left, right].map((item) => (item.ok ? 'ok' : item.code));
    expect(codes).toContain('busy');
  });

  it('checks the journal again inside the lock', async () => {
    const beta = await setUpBeta();
    const { chain, journal, deps } = opened(beta);
    const first = await gatePay(deps, payAsk(beta, DOLLAR));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await journal.put({
      userId: 'user',
      operation: 'pay',
      config: beta.plan.accounts.config,
      signature: 'already',
      signedWire: new Uint8Array([9]),
      lastValidBlockHeight: 100n,
      committedAtMs: 1,
    });
    const sent = await submitSpend(memoryLocks(), {
      permit: first.permit,
      signed: new Uint8Array(64),
      userId: 'user',
      chain,
      journal,
    });
    expect(sent.ok).toBe(false);
    if (sent.ok) return;
    expect(sent.code).toBe('unresolved_journal');
    expect((await journalAllows(journal, 'user', 'stop')).ok).toBe(true);
  });

  it('a stored counter above its limit stops a pay at a late slot', async () => {
    const beta = await setUpBeta();
    const late = 478_662_423n;
    const { chain, deps } = opened(beta, async () => {
      const loaded = await loadSpend(beta);
      const amount = actionU64(loaded.bytes, 1, Permission.TokenRecurringLimit, 40);
      const over = patchActionU64(loaded.bytes, 1, Permission.TokenRecurringLimit, 48, amount + 1n);
      return {
        ...loaded,
        bytes: over,
        view: readAllowance(over, late),
        slot: late,
        pin: { ok: true, slot: late },
      };
    });
    const result = await gatePay(deps, payAsk(beta, 1n));
    expectCode(result, 'window_cap', chain, 0);
  });

  it('Swig refuses one unit over today when our check is not asked', async () => {
    const beta = await setUpBeta();
    const loaded = await loadSpend(beta);
    const ask = payAsk(beta, 1n);
    const role = loaded.view.roles.find((item) =>
      item.contacts.some((row) => row.destination === ask.at),
    );
    const contact = role?.contacts.find((row) => row.destination === ask.at);
    if (role === undefined || contact === undefined) throw new Error('contact missing');
    const planned = await planPay({
      config: loaded.config,
      device: loaded.device,
      roleId: role.id,
      mint: USDC,
      decimals: 6,
      contact: ask.contact,
      amount: contact.window.available + 1n,
      computeBudget: DEVICE_COMPUTE,
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const chain = spendChainOf(beta.svm);
    const compiled = await compileExit(planned.value, chain);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const wire = getBase64Decoder().decode(compiled.value.bytes);
    const simulated = await chain.simulate(wire, [loaded.config], 0n);
    expect(simulated?.answer.failed).toBe(true);
    expect(chain.lastFailure()).toMatch(
      /3032|PermissionDeniedRecurringTokenDestinationLimitExceeded/,
    );
  });

  it('refuses inside the lock when the device key is gone', async () => {
    const beta = await setUpBeta();
    const { chain, journal, deps } = opened(beta);
    const first = await gatePay(deps, payAsk(beta, DOLLAR));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    let sends = 0;
    const sent = await submitSpend(memoryLocks(), {
      permit: first.permit,
      signed: new Uint8Array(64),
      userId: 'user',
      chain: {
        ...chain,
        sendTransaction: () => {
          sends += 1;
          return Promise.resolve({ ok: true as const, value: 'nope' });
        },
      },
      journal,
      deviceAddress: () => Promise.resolve(null),
    });
    expect(sent).toEqual({ ok: false, code: 'device_unavailable' });
    expect(sends).toBe(0);
  });

  it('refuses inside the lock when the device key is a different address', async () => {
    const beta = await setUpBeta();
    const { chain, journal, deps } = opened(beta);
    const first = await gatePay(deps, payAsk(beta, DOLLAR));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    let claims = 0;
    const sent = await submitSpend(memoryLocks(), {
      permit: first.permit,
      signed: new Uint8Array(64),
      userId: 'user',
      chain,
      journal,
      deviceAddress: () => Promise.resolve(OTHER),
      claim: () => {
        claims += 1;
        return Promise.resolve('claimed');
      },
    });
    expect(sent).toEqual({ ok: false, code: 'device_unavailable' });
    expect(claims).toBe(0);
  });

  it('does not claim when the journal is already unresolved', async () => {
    const beta = await setUpBeta();
    const { chain, journal, deps } = opened(beta);
    const first = await gatePay(deps, payAsk(beta, DOLLAR));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await journal.put({
      userId: 'user',
      operation: 'pay',
      config: beta.plan.accounts.config,
      signature: 'already',
      signedWire: new Uint8Array([9]),
      lastValidBlockHeight: 100n,
      committedAtMs: 1,
    });
    let claims = 0;
    const sent = await submitSpend(memoryLocks(), {
      permit: first.permit,
      signed: new Uint8Array(64),
      userId: 'user',
      chain,
      journal,
      claim: () => {
        claims += 1;
        return Promise.resolve('claimed');
      },
    });
    expect(sent.ok).toBe(false);
    if (sent.ok) return;
    expect(sent.code).toBe('unresolved_journal');
    expect(claims).toBe(0);
  });
});
