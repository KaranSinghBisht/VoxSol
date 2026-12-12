import {
  getBase64Encoder,
  getTransactionDecoder,
  signTransaction,
  type Address,
} from '@solana/kit';
import { JUPITER_PROGRAM_ADDRESS, readAllowance } from '@voxsol/allowance';
import {
  accountData,
  addRole,
  ata,
  defaultTradeActions,
  DOLLAR,
  expectOk,
  lamportsOf,
  makeAllowance,
  tokenBalance,
  USDC,
  USDT,
} from '@voxsol/allowance/testing';
import { SYSTEM_PROGRAM } from '@voxsol/solana/check';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import {
  associatedTokenAddress,
  type ObservationRpc,
  type RawAccount,
} from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { sameBytes } from '../src/bytes';
import { guardTransaction } from '../src/check/guard';
import { judgeHome, judgeStop } from '../src/check/judge';
import { planEmergencyHome, planEmergencyStop } from '../src/plan/exit';
import { HOLDINGS } from '../src/tokens';
import { compilePlanned, type Compiled } from '../src/tx/compile';
import { runSimulateExact, type Simulated } from '../src/tx/simulate';

type World = Awaited<ReturnType<typeof makeAllowance>>;
type Svm = World['svm'];

function isFailed(result: object): boolean {
  return result.constructor.name === 'FailedTransactionMetadata';
}

function raw(account: unknown): RawAccount | null {
  if (account === null || account === undefined || typeof account !== 'object') return null;
  if ('exists' in account && account.exists === false) return null;
  if (!('lamports' in account) || !('data' in account) || !('programAddress' in account))
    return null;
  const row = account as {
    lamports: bigint;
    programAddress: Address;
    executable: boolean;
    data: Uint8Array;
  };
  if (row.lamports === 0n) return null;
  return {
    lamports: row.lamports,
    programOwner: row.programAddress,
    executable: row.executable,
    data: Uint8Array.from(row.data),
  };
}

function liteObserve(svm: Svm): ObservationRpc {
  return {
    getAccounts: (addresses) =>
      Promise.resolve({
        slot: svm.getClock().slot,
        accounts: addresses.map((address) => raw(svm.getAccount(address))),
      }),
    simulate: (wire, addresses) => {
      const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
      svm.withSigverify(false);
      try {
        const result: object = svm.simulateTransaction(transaction);
        const none = {
          fee: null,
          preBalances: null,
          preTokenBalances: null,
          loadedAddresses: null,
        };
        if (isFailed(result)) return Promise.resolve({ failed: true, accounts: null, ...none });
        const posts = (result as { postAccounts(): { address: Address }[] }).postAccounts();
        const post = new Map(posts.map((account) => [account.address, account]));
        const accounts = addresses.map((address) => {
          return post.has(address) ? raw(post.get(address)) : raw(svm.getAccount(address));
        });
        return Promise.resolve({ failed: false, accounts, ...none });
      } finally {
        svm.withSigverify(true);
      }
    },
  };
}

async function compiledOf(
  svm: Svm,
  planned: Parameters<typeof compilePlanned>[0],
): Promise<Compiled> {
  const compiled = await compilePlanned(planned, {
    blockhash: svm.latestBlockhash(),
    lastValidBlockHeight: svm.getClock().slot + 150n,
  });
  if (!compiled.ok) expect.fail(compiled.code);
  return compiled.value;
}

async function userTokens(session: Address): Promise<Address[]> {
  return Promise.all(HOLDINGS.map((token) => associatedTokenAddress(session, token.mint)));
}

async function observed(
  svm: Svm,
  compiled: Compiled,
  session: Address,
  config: Address,
): Promise<Simulated> {
  const exact = await runSimulateExact(liteObserve(svm), {
    transaction: compiled.decoded,
    computeBudget: { unitLimit: 200_000, unitPrice: 50_000n, priorityFee: 10_000n },
    wallet: session,
    userTokenAccounts: await userTokens(session),
    config,
  });
  if (!exact.ok) expect.fail(exact.code);
  return exact.value;
}

function tamper(tx: DecodedTransaction, program: Address): DecodedTransaction {
  return {
    ...tx,
    instructions: [
      ...tx.instructions,
      { programAddress: program, accounts: [], data: new Uint8Array() },
    ],
  };
}

async function sendSameBytes(svm: Svm, signer: World['main'], wire: string): Promise<void> {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const signed = await signTransaction([signer.keyPair], transaction);
  const result: object = svm.sendTransaction(signed);
  if (isFailed(result)) {
    const logs = (result as { meta(): { logs(): string[] } }).meta().logs();
    expect.fail(logs.join('\n'));
  }
}

describe('the program runs a transaction this page has checked', () => {
  it('stops the role after the page guard and judge accept the same bytes', async () => {
    const allowance = await makeAllowance();
    const { svm, main, swig } = allowance;
    expectOk(await addRole(allowance, allowance.device.address, defaultTradeActions()));
    const config = swig.config;
    const ids = readAllowance(accountData(svm, config), 0n)
      .roles.map((role) => role.id)
      .filter((id) => id > 0);
    const planned = planEmergencyStop({
      config,
      session: main.address,
      roleIds: ids,
      rentClaimer: null,
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const compiled = await compiledOf(svm, planned.value);
    const guarded = await guardTransaction(compiled.decoded, main.address, config, 'stop');
    expect(guarded.ok, !guarded.ok ? guarded.code : '').toBe(true);
    if (!guarded.ok) return;
    const exact = await observed(svm, compiled, main.address, config);
    const removed = planned.value.effects.flatMap((effect) =>
      effect.kind === 'remove_role' ? [effect.roleId] : [],
    );
    const judged = await judgeStop({
      tx: compiled.decoded,
      session: main.address,
      config,
      configBefore: exact.configBefore,
      configAfter: exact.configAfter,
      removed,
      observed: exact.observed,
    });
    expect(judged.ok, !judged.ok ? judged.code : '').toBe(true);
    if (!judged.ok) return;
    const hostile = await guardTransaction(
      tamper(compiled.decoded, SYSTEM_PROGRAM),
      main.address,
      config,
      'stop',
    );
    expect(hostile).toEqual({ ok: false, code: 'program_not_allowed' });
    await sendSameBytes(svm, main, compiled.wire);
    const left = readAllowance(accountData(svm, config), 0n).roles.map((role) => role.id);
    expect(left).toEqual([...judged.value.kept]);
    expect(sameBytes(accountData(svm, config), exact.configAfter)).toBe(true);
  });

  it('brings SOL, wrapped SOL, USDC and USDT home after the page judge accepts', async () => {
    const allowance = await makeAllowance();
    const { svm, main, swig, wallet } = allowance;
    const rent = svm.minimumBalanceForRentExemption(0n);
    const planned = await planEmergencyHome({
      config: swig.config,
      session: main.address,
      rentClaimer: null,
      tokens: [
        { mint: USDC, decimals: 6, amount: tokenBalance(svm, wallet.usdc) },
        { mint: USDT, decimals: 6, amount: tokenBalance(svm, wallet.usdt) },
      ],
      unwrapSol: true,
      closeTokenAccounts: true,
      walletLamports: lamportsOf(svm, swig.wallet),
      rentExemptMinimum: rent,
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const compiled = await compiledOf(svm, planned.value);
    const guarded = await guardTransaction(compiled.decoded, main.address, swig.config, 'home');
    expect(guarded.ok, !guarded.ok ? guarded.code : '').toBe(true);
    if (!guarded.ok) return;
    const exact = await observed(svm, compiled, main.address, swig.config);
    const judged = await judgeHome({
      tx: compiled.decoded,
      session: main.address,
      config: swig.config,
      configBefore: exact.configBefore,
      configAfter: exact.configAfter,
      effects: planned.value.effects,
      observed: exact.observed,
      rentExemptMinimum: rent,
      tokenRent: svm.minimumBalanceForRentExemption(165n),
      before: exact.before,
    });
    expect(judged.ok, !judged.ok ? judged.code : '').toBe(true);
    if (!judged.ok) return;
    const hostile = await guardTransaction(
      tamper(compiled.decoded, JUPITER_PROGRAM_ADDRESS),
      main.address,
      swig.config,
      'home',
    );
    expect(hostile).toEqual({ ok: false, code: 'program_not_allowed' });
    const before = lamportsOf(svm, main.address);
    await sendSameBytes(svm, main, compiled.wire);
    expect(tokenBalance(svm, await ata(main.address, USDC))).toBe(100n * DOLLAR);
    expect(tokenBalance(svm, await ata(main.address, USDT))).toBe(100n * DOLLAR);
    expect(svm.getAccount(wallet.wsol).exists).toBe(false);
    expect(lamportsOf(svm, swig.wallet)).toBe(rent);
    expect(lamportsOf(svm, main.address)).toBeGreaterThan(before);
    expect(sameBytes(accountData(svm, swig.config), exact.configAfter)).toBe(true);
  });
});
