// Addresses the caller states, checked again against the derivations this
// package already uses. A "token account" that is not the associated account
// for the mint, or a wallet address that is not the config's, is refused
// before any balance is read.

import type { Address } from '@solana/kit';

import { WRAPPED_SOL_MINT } from '../presets';
import {
  findAllowanceTokenAccount,
  findAssociatedTokenAccount,
  findSwigAccounts,
  findSwigWalletAddress,
} from '../program';
import type { ExpectedRootLedger, ExpectedSetup, HomeMovement } from './root-expected';
import type { RootRefusal } from './root-refusals';

async function swigAddresses(expected: ExpectedRootLedger): Promise<RootRefusal | null> {
  if (expected.id !== undefined) {
    const derived = await findSwigAccounts(expected.id);
    const mismatch = derived.config !== expected.config || derived.wallet !== expected.wallet;
    if (mismatch) return 'inconsistent_addresses';
    return null;
  }
  const wallet = await findSwigWalletAddress(expected.config);
  if (wallet !== expected.wallet) return 'inconsistent_addresses';
  return null;
}

async function creditAddresses(expected: ExpectedSetup): Promise<RootRefusal | null> {
  for (const credit of expected.tokens) {
    const to = await findAllowanceTokenAccount(expected.wallet, credit.mint);
    if (credit.to !== to) return 'inconsistent_addresses';
    if (credit.from === null) {
      if (credit.mint !== WRAPPED_SOL_MINT) return 'inconsistent_addresses';
      continue;
    }
    const from = await findAssociatedTokenAccount(expected.main, credit.mint);
    if (credit.from !== from) return 'inconsistent_addresses';
  }
  return null;
}

async function derivedFor(
  expected: ExpectedSetup,
  owner: Address,
  mint: Address,
): Promise<Address | null> {
  // Setup's new token accounts belong to the allowance wallet. A main-wallet
  // open is a Move home, and that path checks it on its own.
  if (owner !== expected.wallet) return null;
  return findAllowanceTokenAccount(expected.wallet, mint);
}

async function createdAddresses(expected: ExpectedSetup): Promise<RootRefusal | null> {
  for (const created of expected.createdTokenAccounts) {
    const derived = await derivedFor(expected, created.owner, created.mint);
    const matches = derived !== null && derived === created.account;
    if (!matches) return 'inconsistent_addresses';
  }
  return null;
}

function gainAllowlist(expected: ExpectedSetup): Set<string> {
  const allowed = new Set<string>([expected.config, expected.wallet, expected.device]);
  for (const created of expected.createdTokenAccounts) allowed.add(created.account);
  for (const credit of expected.tokens) allowed.add(credit.to);
  return allowed;
}

function duplicateCreated(expected: ExpectedSetup): RootRefusal | null {
  const seen = new Set<string>();
  for (const created of expected.createdTokenAccounts) {
    if (seen.has(created.account)) return 'invalid_expected';
    seen.add(created.account);
  }
  return null;
}

/** Repeated accounts, the main wallet as a funded account, or a gain outside the allowance's own addresses. */
export function gainShape(expected: ExpectedSetup): RootRefusal | null {
  const allowed = gainAllowlist(expected);
  const seen = new Set<string>();
  for (const gain of expected.lamportGains) {
    if (gain.address === expected.main) return 'invalid_expected';
    if (!allowed.has(gain.address)) return 'inconsistent_addresses';
    if (seen.has(gain.address)) return 'invalid_expected';
    seen.add(gain.address);
  }
  const duplicated = duplicateCreated(expected);
  if (duplicated !== null) return duplicated;
  const funded = expected.createdTokenAccounts.every((created) => seen.has(created.account));
  if (!funded) return 'invalid_expected';
  const destinations = expected.tokens.map((credit) => credit.to);
  if (new Set(destinations).size !== destinations.length) return 'invalid_expected';
  return null;
}

async function moveAddresses(home: HomeMovement): Promise<RootRefusal | null> {
  for (const move of home.tokens) {
    const from = await findAllowanceTokenAccount(home.wallet, move.mint);
    const to = await findAssociatedTokenAccount(home.main, move.mint);
    if (move.from !== from) return 'inconsistent_addresses';
    if (move.to !== to) return 'inconsistent_addresses';
  }
  return null;
}

async function openAddresses(home: HomeMovement): Promise<RootRefusal | null> {
  for (const open of home.opens) {
    const account = await findAssociatedTokenAccount(home.main, open.mint);
    if (open.account !== account) return 'inconsistent_addresses';
  }
  return null;
}

async function closeAddresses(home: HomeMovement): Promise<RootRefusal | null> {
  for (const close of home.closes) {
    const account = await findAllowanceTokenAccount(home.wallet, close.mint);
    if (close.account !== account) return 'inconsistent_addresses';
  }
  return null;
}

async function homeAddresses(home: HomeMovement): Promise<RootRefusal | null> {
  const moves = await moveAddresses(home);
  if (moves !== null) return moves;
  const opens = await openAddresses(home);
  if (opens !== null) return opens;
  return closeAddresses(home);
}

function claimerCollides(expected: ExpectedRootLedger): RootRefusal | null {
  if (expected.kind !== 'stop' && expected.kind !== 'stop_and_home') return null;
  if (expected.rentClaimer === expected.config) return 'invalid_expected';
  if (expected.rentClaimer === expected.wallet) return 'invalid_expected';
  if (expected.kind === 'stop') return null;
  for (const open of expected.opens) {
    if (open.account === expected.rentClaimer) return 'invalid_expected';
  }
  for (const close of expected.closes) {
    if (close.account === expected.rentClaimer) return 'invalid_expected';
  }
  for (const move of expected.tokens) {
    if (move.from === expected.rentClaimer) return 'invalid_expected';
    if (move.to === expected.rentClaimer) return 'invalid_expected';
  }
  return null;
}

/** Every address this package can derive, checked against `expected`. Stops have no token accounts to derive. */
export async function consistentAddresses(
  expected: ExpectedRootLedger,
): Promise<RootRefusal | null> {
  const swig = await swigAddresses(expected);
  if (swig !== null) return swig;
  const claimer = claimerCollides(expected);
  if (claimer !== null) return claimer;
  if (expected.kind === 'setup') {
    const credits = await creditAddresses(expected);
    if (credits !== null) return credits;
    return createdAddresses(expected);
  }
  if (expected.kind === 'stop') return null;
  return homeAddresses(expected);
}
