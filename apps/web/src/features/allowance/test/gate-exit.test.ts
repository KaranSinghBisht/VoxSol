import { generateKeyPairSigner, lamports, type Address } from '@solana/kit';
import { getCloseAccountInstruction } from '@solana-program/token';
import { findAllowanceTokenAccount, getSetRentClaimerInstruction } from '@voxsol/allowance';
import {
  ata,
  DOLLAR,
  expectOk,
  send,
  setTokenAccount,
  SOL,
  tokenBalance,
  USDC,
  USDT,
  WSOL,
} from '@voxsol/allowance/testing';
import { COMPUTE_BUDGET_PROGRAM } from '@voxsol/solana/check';
import { describe, expect, it } from 'vitest';
import { gateMoveHome, gateStop, gateStopAndHome, type ExitResult } from '../gate';
import { followAllowance } from '../gate/follow';
import { allowanceJournal } from '../gate/journal';
import { submitAllowance } from '../gate/submit';
import type { ExitChoices, ExitDeps } from '../gate/types';
import type { PermitSummary } from '../gate/summary';
import { signAllowance } from '@/features/signing/sign-allowance';
import type { SigningDeps } from '@/features/signing/sign-steps';
import { signLikePrivy } from '@/features/signing/test/checked-send';
import {
  addForeignRole,
  betaWorld,
  chainOf,
  factsOf,
  rootWorld,
  type ExitWorld,
  type WorldFacts,
} from './exit-world';
import { SYSTEM_PROGRAM } from './helpers';
import type { LiteChain } from './litesvm-chain';
import { memoryDatabase } from './memory';

const NOW = 5_000;
const KEEP: ExitChoices = { unwrapSol: false, closeTokenAccounts: false };
const BOTH: ExitChoices = { unwrapSol: true, closeTokenAccounts: true };
const HANG = (): Promise<void> => new Promise(() => undefined);

function signing(world: ExitWorld): SigningDeps {
  const main = world.main;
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

function depsOf(chain: LiteChain): ExitDeps {
  return { chain, now: () => NOW };
}

function readOf(world: ExitWorld): () => Promise<WorldFacts> {
  return () => factsOf(world);
}

function cameHome(summary: PermitSummary): boolean {
  return summary.observed.movements.some((movement) => movement.arrives > 0n);
}

async function finish(
  world: ExitWorld,
  run: (read: () => Promise<WorldFacts>, deps: ExitDeps) => Promise<ExitResult>,
): Promise<PermitSummary> {
  const chain = chainOf(world);
  const gated = await run(readOf(world), depsOf(chain));
  expect(gated.ok, chain.lastFailure()).toBe(true);
  if (!gated.ok) throw new Error(gated.code);
  expect(Object.isFrozen(gated.permit)).toBe(true);
  expect(Object.isFrozen(gated.permit.summary)).toBe(true);
  expect(Object.isFrozen(gated.permit.summary.observed)).toBe(true);
  expect(Object.isFrozen(gated.permit.summary.observed.movements)).toBe(true);
  expect(gated.permit.summary).not.toHaveProperty('wire');
  expect(gated.permit.summary).not.toHaveProperty('comesHome');
  const signed = await signAllowance(signing(world), gated.permit, () =>
    Promise.resolve(gated.permit),
  );
  expect(signed.ok).toBe(true);
  if (!signed.ok) throw new Error(signed.failure);
  const journal = allowanceJournal(() => memoryDatabase().factory);
  const sent = await submitAllowance({
    permit: signed.value.permit,
    signed: signed.value.bytes,
    userId: 'user',
    chain,
    journal,
    delay: HANG,
  });
  expect(sent.ok, chain.lastFailure()).toBe(true);
  if (!sent.ok) throw new Error(sent.code);
  expect(sent.journaled).toBe(true);
  expect(sent.accepted).toBe(true);
  const followed = await followAllowance(chain, sent.sent, journal);
  expect(followed).toMatchObject({ verdict: 'final', pollAfterMs: null, submitTimeoutMs: 15_000 });
  expect((await journal.get('user')).status).toBe('empty');
  return gated.permit.summary;
}

function setLamports(world: ExitWorld, amount: bigint): void {
  const account = world.svm.getAccount(world.main.address);
  if (!account.exists) throw new Error('the main wallet is missing');
  world.svm.setAccount({
    address: world.main.address,
    programAddress: account.programAddress,
    data: Uint8Array.from(account.data),
    executable: account.executable,
    lamports: lamports(amount),
    space: BigInt(account.data.length),
  });
}

/** Freezes a token account, as its mint's issuer could. */
function freeze(world: ExitWorld, at: Address): void {
  const account = world.svm.getAccount(at);
  if (!account.exists) throw new Error('nothing to freeze');
  const data = Uint8Array.from(account.data);
  data[108] = 2;
  world.svm.setAccount({ ...account, data });
}

async function closeMainUsdc(world: ExitWorld): Promise<void> {
  const usdc = await ata(world.main.address, USDC);
  setTokenAccount(world.svm, usdc, USDC, world.main.address, 0n);
  expectOk(
    await send(world.svm, world.main, [
      getCloseAccountInstruction({
        account: usdc,
        destination: world.main.address,
        owner: world.main,
      }),
    ]),
  );
  expect(world.svm.getAccount(usdc).exists).toBe(false);
}

describe('exits on the Swig program', () => {
  it('has nothing to stop when the only role is the root', async () => {
    const world = await rootWorld();
    const gated = await gateStop(readOf(world), depsOf(chainOf(world)));
    expect(gated).toEqual({ ok: false, code: 'nothing_to_do' });
  });

  it('moves SOL home from an allowance this app funded and then follows the signature', async () => {
    const summary = await finish(await rootWorld(), (read, deps) => gateMoveHome(read, KEEP, deps));
    expect(summary.operation).toBe('move_home');
    expect(cameHome(summary)).toBe(true);
  }, 60_000);

  it('stops a role this app never added', async () => {
    const world = await rootWorld();
    await addForeignRole(world);
    const summary = await finish(world, (read, deps) => gateStop(read, deps));
    expect(summary.operation).toBe('stop');
    expect(summary.removedRoleIds).toContain(1);
    expect(summary.continues).toBe(false);
  }, 60_000);

  it('stops the first roles now and says the rest are still there', async () => {
    const world = await rootWorld();
    for (let count = 0; count < 5; count += 1) await addForeignRole(world);
    const summary = await finish(world, (read, deps) => gateStop(read, deps));
    expect(summary.continues).toBe(true);
    expect(summary.removedRoleIds).toHaveLength(4);
    expect(summary.remainingRoleIds.length).toBeGreaterThan(0);
  }, 60_000);

  it('names the rent claimer that is already on the account', async () => {
    const world = await rootWorld();
    const stranger = await generateKeyPairSigner();
    world.svm.airdrop(stranger.address, lamports(SOL));
    expectOk(
      await send(world.svm, world.main, [
        getSetRentClaimerInstruction({
          swig: world.config,
          payer: world.main,
          actingRoleId: 0,
          actingAuthority: world.main,
          rentClaimer: stranger.address,
        }),
      ]),
    );
    await addForeignRole(world);
    const summary = await finish(world, (read, deps) => gateStop(read, deps));
    expect(summary.rentTo).toBe(stranger.address);
  }, 60_000);

  it('stops the beta allowance', async () => {
    const summary = await finish(await betaWorld(), (read, deps) => gateStop(read, deps));
    expect(summary.operation).toBe('stop');
    expect(summary.removedRoleIds.length).toBeGreaterThan(0);
  }, 60_000);

  it('moves the beta allowance home without closing or unwrapping', async () => {
    const world = await betaWorld();
    const before = await factsOf(world);
    const wrapped = before.balances.wrappedSol;
    if (wrapped === null) throw new Error('the beta allowance has no wrapped SOL');
    const usdc = before.balances.tokens.find((token) => token.mint === USDC);
    if (usdc === undefined) throw new Error('the beta allowance has no USDC');
    const held = tokenBalance(world.svm, wrapped.account);
    const summary = await finish(world, (read, deps) => gateMoveHome(read, KEEP, deps));
    expect(summary.operation).toBe('move_home');
    expect(cameHome(summary)).toBe(true);
    expect(summary.leftBehind.length).toBeGreaterThan(0);
    expect(tokenBalance(world.svm, wrapped.account)).toBe(held);
    expect(world.svm.getAccount(usdc.account).exists).toBe(true);
  }, 60_000);

  it('moves the beta allowance home, closing token accounts and unwrapping SOL', async () => {
    const world = await betaWorld();
    const before = await factsOf(world);
    const wrapped = before.balances.wrappedSol;
    if (wrapped === null) throw new Error('the beta allowance has no wrapped SOL');
    const usdc = before.balances.tokens.find((token) => token.mint === USDC);
    if (usdc === undefined) throw new Error('the beta allowance has no USDC');
    const summary = await finish(world, (read, deps) => gateMoveHome(read, BOTH, deps));
    expect(summary.operation).toBe('move_home');
    expect(summary.leftBehind.length).toBeGreaterThan(0);
    const closed = summary.observed.accounts.some(
      (account) => account.before !== null && account.after === null,
    );
    expect(closed).toBe(true);
    expect(world.svm.getAccount(wrapped.account).exists).toBe(false);
    expect(world.svm.getAccount(usdc.account).exists).toBe(false);
  }, 60_000);

  it('stops and brings funds home in one transaction', async () => {
    const summary = await finish(await betaWorld(), (read, deps) =>
      gateStopAndHome(read, BOTH, deps),
    );
    expect(summary.operation).toBe('stop_and_home');
    expect(summary.removedRoleIds.length).toBeGreaterThan(0);
    expect(cameHome(summary)).toBe(true);
  }, 60_000);

  it('recreates a main token account that was missing', async () => {
    const world = await betaWorld();
    const usdc = await ata(world.main.address, USDC);
    await closeMainUsdc(world);
    await finish(world, (read, deps) => gateMoveHome(read, KEEP, deps));
    expect(world.svm.getAccount(usdc).exists).toBe(true);
  }, 60_000);

  it('opens a USDC account that held one lamport of dust and still moves the tokens', async () => {
    const world = await betaWorld();
    const usdc = await ata(world.main.address, USDC);
    world.svm.setAccount({
      address: usdc,
      programAddress: SYSTEM_PROGRAM,
      data: new Uint8Array(),
      executable: false,
      lamports: lamports(1n),
      space: 0n,
    });
    const dusted = world.svm.getAccount(usdc);
    if (!dusted.exists) throw new Error('the dust was not written');
    expect(dusted.lamports).toBe(1n);
    await finish(world, (read, deps) => gateMoveHome(read, KEEP, deps));
    expect(world.svm.getAccount(usdc).exists).toBe(true);
    expect(tokenBalance(world.svm, usdc)).toBeGreaterThan(0n);
  }, 60_000);

  it('moves SOL home when unwrap was asked and wrapped SOL does not exist', async () => {
    const world = await rootWorld();
    const before = await factsOf(world);
    expect(before.balances.wrappedSol).toBeNull();
    const summary = await finish(world, (read, deps) => gateMoveHome(read, BOTH, deps));
    expect(summary.operation).toBe('move_home');
    expect(cameHome(summary)).toBe(true);
  }, 60_000);

  it('does not unwrap or close when the rent claimer is not the main wallet', async () => {
    const world = await rootWorld();
    const wrappedAt = await findAllowanceTokenAccount(world.wallet, WSOL);
    const usdcAt = await findAllowanceTokenAccount(world.wallet, USDC);
    setTokenAccount(world.svm, wrappedAt, WSOL, world.wallet, SOL / 20n);
    setTokenAccount(world.svm, usdcAt, USDC, world.wallet, 10n * DOLLAR);
    const stranger = await generateKeyPairSigner();
    world.svm.airdrop(stranger.address, lamports(SOL));
    expectOk(
      await send(world.svm, world.main, [
        getSetRentClaimerInstruction({
          swig: world.config,
          payer: world.main,
          actingRoleId: 0,
          actingAuthority: world.main,
          rentClaimer: stranger.address,
        }),
      ]),
    );
    const before = await factsOf(world);
    expect(before.account.rentClaimer).toBe(stranger.address);
    expect(before.balances.wrappedSol).not.toBeNull();
    const held = tokenBalance(world.svm, wrappedAt);
    expect(held).toBeGreaterThan(0n);
    await finish(world, (read, deps) => gateMoveHome(read, BOTH, deps));
    expect(tokenBalance(world.svm, wrappedAt)).toBe(held);
    expect(world.svm.getAccount(usdcAt).exists).toBe(true);
  }, 60_000);

  it('unwraps and closes when the account names no rent claimer', async () => {
    const world = await rootWorld();
    const wrappedAt = await findAllowanceTokenAccount(world.wallet, WSOL);
    const usdcAt = await findAllowanceTokenAccount(world.wallet, USDC);
    setTokenAccount(world.svm, wrappedAt, WSOL, world.wallet, SOL / 20n);
    setTokenAccount(world.svm, usdcAt, USDC, world.wallet, 10n * DOLLAR);
    expect((await factsOf(world)).account.rentClaimer).toBeNull();
    await finish(world, (read, deps) => gateMoveHome(read, BOTH, deps));
    expect(world.svm.getAccount(wrappedAt).exists).toBe(false);
    expect(world.svm.getAccount(usdcAt).exists).toBe(false);
  }, 60_000);

  it('fits the biggest exit in one transaction and its compute limit', async () => {
    const world = await betaWorld();
    await addForeignRole(world);
    await addForeignRole(world);
    await closeMainUsdc(world);
    const summary = await finish(world, (read, deps) => gateStopAndHome(read, BOTH, deps));
    expect(summary).toMatchObject({ operation: 'stop_and_home', continues: false });
    expect(summary.removedRoleIds).toHaveLength(4);
    expect(summary.remainingRoleIds).toEqual([]);
  }, 60_000);

  it('brings USDC home when the main wallet holds 0.004 SOL and has no USDC account', async () => {
    const world = await betaWorld();
    const usdc = await ata(world.main.address, USDC);
    await closeMainUsdc(world);
    setLamports(world, 4_000_000n);
    expect(world.svm.getBalance(world.main.address)).toBe(4_000_000n);
    await finish(world, (read, deps) => gateMoveHome(read, KEEP, deps));
    expect(tokenBalance(world.svm, usdc)).toBeGreaterThan(0n);
  }, 60_000);

  it('stops the AI when what it holds cannot be read, alone or on the way to bringing it home', async () => {
    const world = await betaWorld();
    const read = async () => ({ ...(await factsOf(world)), balances: null });
    const chain = chainOf(world);
    const stop = await gateStop(read, depsOf(chain));
    expect(stop.ok && stop.permit.summary.continues, chain.lastFailure()).toBe(false);
    const both = await gateStopAndHome(read, BOTH, depsOf(chain));
    expect(both.ok && both.permit.summary, chain.lastFailure()).toMatchObject({
      operation: 'stop',
      continues: true,
    });
    expect(await gateMoveHome(read, BOTH, depsOf(chain))).toEqual({
      ok: false,
      code: 'chain_unavailable',
    });
  }, 60_000);

  it('brings the rest home when the main wallet’s own USDC account is frozen, and says what stays', async () => {
    const world = await betaWorld();
    const usdt = await ata(world.main.address, USDT);
    const before = tokenBalance(world.svm, usdt);
    freeze(world, await ata(world.main.address, USDC));
    const summary = await finish(world, (read, deps) => gateStopAndHome(read, BOTH, deps));
    expect(summary.stuck).toMatchObject([{ mint: USDC, reason: 'cannot_receive' }]);
    expect(tokenBalance(world.svm, usdt)).toBeGreaterThan(before);
    const { wallet } = (await factsOf(world)).balances;
    const left = await findAllowanceTokenAccount(wallet, USDC);
    expect(tokenBalance(world.svm, left)).toBeGreaterThan(0n);
  }, 60_000);

  it('brings the rest home when the allowance’s own USDC is frozen, and says what stays', async () => {
    const world = await betaWorld();
    freeze(world, await findAllowanceTokenAccount(world.wallet, USDC));
    const summary = await finish(world, (read, deps) => gateMoveHome(read, BOTH, deps));
    expect(summary.stuck).toMatchObject([{ mint: USDC, reason: 'frozen' }]);
    expect(cameHome(summary)).toBe(true);
  }, 60_000);

  it('answers, rather than throws, about an account no transaction can be made for', async () => {
    const world = await rootWorld();
    await addForeignRole(world);
    const facts = await factsOf(world);
    const account = { ...facts.account, rentClaimer: COMPUTE_BUDGET_PROGRAM };
    const read = () => Promise.resolve({ ...facts, account });
    const gated = await gateStop(read, depsOf(chainOf(world)));
    expect(gated.ok).toBe(false);
  }, 60_000);

  it('succeeds on a second read when the first balance was already wrong', async () => {
    const world = await betaWorld();
    const chain = chainOf(world);
    let calls = 0;
    const read = async (): Promise<WorldFacts> => {
      calls += 1;
      const facts = await factsOf(world);
      if (calls > 1) return facts;
      return {
        ...facts,
        balances: {
          ...facts.balances,
          tokens: facts.balances.tokens.map((token) =>
            token.mint === USDC ? { ...token, amount: token.amount + 1n } : token,
          ),
        },
      };
    };
    const gated = await gateMoveHome(read, KEEP, depsOf(chain));
    expect(gated.ok, chain.lastFailure()).toBe(true);
    expect(calls).toBe(2);
  }, 60_000);
});
