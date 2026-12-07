// A ready allowance for the tests: a main wallet (root, ed25519, generated
// here; no real key), a device key, a Swig created by our own builder, and
// token accounts for SOL (wrapped), USDC, USDT and one token the roles never
// cover.

import { generateKeyPairSigner, lamports, type Address, type KeyPairSigner } from '@solana/kit';
import type { LiteSVM } from 'litesvm';
import { expect } from 'vitest';

import {
  getAddRoleInstruction,
  getCreateSwigInstruction,
  JUPITER_PROGRAM_ADDRESS,
  SWIG_PROGRAM_ADDRESS,
  payRoleActions,
  tradeRoleActions,
  type SwigAccounts,
  type SwigAction,
} from '../../src';
import { createSvm, send, type Outcome } from './svm';
import { fundAta, OTHER, setAllMints, USDC, USDT, WSOL } from './tokens';

export const SOL = 1_000_000_000n;
export const DOLLAR = 1_000_000n; // USDC and USDT have 6 decimals
/** A short window so tests can step past it; production uses about a day of slots. */
export const TEST_WINDOW = 1_000n;

export interface Holdings {
  readonly usdc: Address;
  readonly usdt: Address;
  readonly wsol: Address;
  readonly other: Address;
}

export interface Allowance {
  readonly svm: LiteSVM;
  readonly main: KeyPairSigner;
  readonly device: KeyPairSigner;
  readonly swig: SwigAccounts;
  /** The allowance's token accounts, owned by the Swig wallet address. */
  readonly wallet: Holdings;
}

export function expectOk(outcome: Outcome): asserts outcome is Extract<Outcome, { ok: true }> {
  if (!outcome.ok) {
    expect.fail(`Transaction refused: ${JSON.stringify(outcome, bigintSafe)}`);
  }
}

export interface Refusal {
  /** The program that must have failed first. Swig unless stated. */
  readonly by?: Address;
  readonly custom?: number;
  readonly builtin?: string;
}

/** Asserts the transaction ran and failed in `by` (Swig by default) with this error. */
export function expectRefused(outcome: Outcome, expected: Refusal) {
  expect(outcome.ok, 'expected the program to refuse').toBe(false);
  if (outcome.ok) {
    return;
  }
  expect(outcome.program, `failing program, logs: ${outcome.logs.join(' | ')}`).toBe(
    expected.by ?? SWIG_PROGRAM_ADDRESS,
  );
  expect(outcome.custom).toBe(expected.custom ?? null);
  expect(outcome.builtin).toBe(expected.builtin ?? null);
}

/** Asserts the transaction was over the 1,232-byte limit, so it was never sent. */
export function expectTooLarge(outcome: Outcome) {
  expect(outcome.ok).toBe(false);
  expect(outcome.ok ? null : outcome.builtin).toBe('TooLarge');
}

function bigintSafe(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

export function randomId(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

export async function makeAllowance(): Promise<Allowance> {
  const svm = createSvm();
  setAllMints(svm);
  const main = await generateKeyPairSigner();
  const device = await generateKeyPairSigner();
  svm.airdrop(main.address, lamports(10n * SOL));
  svm.airdrop(device.address, lamports(SOL / 100n));
  const created = await getCreateSwigInstruction({
    payer: main,
    id: randomId(),
    root: main.address,
  });
  expectOk(await send(svm, main, [created.instruction]));
  const owner = created.accounts.wallet;
  svm.airdrop(owner, lamports(SOL / 10n));
  const wallet: Holdings = {
    usdc: await fundAta(svm, owner, USDC, 100n * DOLLAR),
    usdt: await fundAta(svm, owner, USDT, 100n * DOLLAR),
    wsol: await fundAta(svm, owner, WSOL, SOL),
    other: await fundAta(svm, owner, OTHER, 1_000_000n),
  };
  return { svm, main, device, swig: created.accounts, wallet };
}

/** The root (the main wallet) gives `key` a role. */
export async function addRole(a: Allowance, key: Address, actions: readonly SwigAction[]) {
  const ix = getAddRoleInstruction({
    swig: a.swig.config,
    payer: a.main,
    actingRoleId: 0,
    actingAuthority: a.main,
    authority: key,
    actions,
  });
  return send(a.svm, a.main, [ix]);
}

export const DEFAULT_TRADE = {
  swapProgram: JUPITER_PROGRAM_ADDRESS,
  windowSlots: TEST_WINDOW,
  caps: [
    { mint: USDC, perWindow: 10n * DOLLAR, total: 25n * DOLLAR },
    { mint: USDT, perWindow: 10n * DOLLAR, total: 25n * DOLLAR },
    { mint: WSOL, perWindow: SOL / 10n, total: SOL / 4n },
  ],
} as const;

export function defaultTradeActions(): SwigAction[] {
  return tradeRoleActions(DEFAULT_TRADE);
}

export interface Contact {
  readonly owner: KeyPairSigner;
  readonly usdc: Address;
  readonly usdt: Address;
}

export async function makeContacts(svm: LiteSVM, count: number): Promise<Contact[]> {
  const contacts: Contact[] = [];
  for (let i = 0; i < count; i += 1) {
    const owner = await generateKeyPairSigner();
    contacts.push({
      owner,
      usdc: await fundAta(svm, owner.address, USDC, 0n),
      usdt: await fundAta(svm, owner.address, USDT, 0n),
    });
  }
  return contacts;
}

/** USDC and USDT to each contact, 5 dollars of each per window. */
export function defaultPayActions(contacts: readonly Contact[]): SwigAction[] {
  return payRoleActions({
    windowSlots: TEST_WINDOW,
    recipients: contacts.flatMap((c) => [
      { owner: c.owner.address, mint: USDC, tokenAccount: c.usdc, perWindow: 5n * DOLLAR },
      { owner: c.owner.address, mint: USDT, tokenAccount: c.usdt, perWindow: 5n * DOLLAR },
    ]),
  });
}
