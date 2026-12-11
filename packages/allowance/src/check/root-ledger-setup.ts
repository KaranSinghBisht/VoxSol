// A setup transaction's money: the main wallet funds exactly the accounts
// the plan names, token amounts arrive only on the allowance's own accounts,
// and every new token account belongs to the allowance wallet for the mint
// it names.

import type { Address } from '@solana/kit';
import { isUnopened, type AccountState } from '@voxsol/solana/observe';

import { SWIG_PROGRAM_ADDRESS, SYSTEM_PROGRAM_ADDRESS } from '../program';
import { TOKEN_PROGRAM_ADDRESS } from '../presets';
import { deltaAt, outsideSet, payerBalance, type Delta } from './root-balance';
import { gainShape } from './root-ledger-addresses';
import type { ExpectedSetup } from './root-expected';
import { passes, refuse, type RootChecked, type RootRefusal } from './root-refusals';

function gainSum(deltas: readonly Delta[], expected: ExpectedSetup): RootChecked<bigint> {
  let sum = 0n;
  for (const gain of expected.lamportGains) {
    const found = deltaAt(deltas, gain.address);
    if (!found.ok) return refuse('account_not_observed');
    if (found.value.lamports !== gain.lamports) return refuse('wrong_amount');
    sum += gain.lamports;
  }
  return passes(sum);
}

function tokenCredits(deltas: readonly Delta[], expected: ExpectedSetup): RootRefusal | null {
  for (const credit of expected.tokens) {
    const to = deltaAt(deltas, credit.to);
    if (!to.ok) return 'account_not_observed';
    if (to.value.tokens !== credit.amount) return 'wrong_amount';
    if (credit.from === null) continue;
    const from = deltaAt(deltas, credit.from);
    if (!from.ok) return 'account_not_observed';
    if (from.value.tokens !== -credit.amount) return 'wrong_amount';
    if (from.value.lamports !== 0n) return 'unexpected_lamports';
  }
  return null;
}

function unlistedTokens(deltas: readonly Delta[], expected: ExpectedSetup): RootRefusal | null {
  const explained = new Set<string>();
  for (const credit of expected.tokens) {
    explained.add(credit.to);
    if (credit.from !== null) explained.add(credit.from);
  }
  for (const delta of deltas) {
    const stray = delta.tokens !== 0n && !explained.has(delta.address);
    if (stray) return 'unexpected_tokens';
  }
  return null;
}

function oneCreated(delta: Delta, owner: Address, mint: Address): RootRefusal | null {
  const token = delta.after?.token ?? null;
  if (token === null) return 'wrong_owner';
  if (token.owner !== owner) return 'wrong_owner';
  if (token.mint !== mint) return 'wrong_mint';
  const program = delta.after?.programOwner;
  if (program !== TOKEN_PROGRAM_ADDRESS) return 'wrong_owner';
  if (token.delegate !== null) return 'authority_changed';
  if (token.closeAuthority !== null) return 'authority_changed';
  return null;
}

function createdAccounts(deltas: readonly Delta[], expected: ExpectedSetup): RootRefusal | null {
  for (const created of expected.createdTokenAccounts) {
    const found = deltaAt(deltas, created.account);
    // The gain check already refused a missing created account. This narrows the type.
    if (!found.ok) return 'account_not_observed';
    const reason = oneCreated(found.value, created.owner, created.mint);
    if (reason !== null) return reason;
  }
  return null;
}

function configOwned(deltas: readonly Delta[], config: Address): RootRefusal | null {
  const found = deltaAt(deltas, config);
  if (!found.ok) return 'account_not_observed';
  const owner = found.value.after?.programOwner;
  if (owner !== SWIG_PROGRAM_ADDRESS) return 'wrong_owner';
  return null;
}

/** The wallet address and the device key are empty system accounts. Absent on a later role transaction: skipped. */
function systemIfObserved(deltas: readonly Delta[], at: Address): RootRefusal | null {
  const found = deltas.find((delta) => delta.address === at);
  if (found === undefined) return null;
  if (found.after === null) return null;
  const after = found.after;
  if (after.programOwner !== SYSTEM_PROGRAM_ADDRESS) return 'wrong_owner';
  if (after.dataLength !== 0) return 'wrong_owner';
  if (after.executable) return 'wrong_owner';
  return null;
}

function tokenSide(state: AccountState | null, mint: Address, owner: Address): RootRefusal | null {
  if (state === null) return 'wrong_owner';
  if (state.programOwner !== TOKEN_PROGRAM_ADDRESS) return 'wrong_owner';
  if (state.token === null) return 'wrong_owner';
  if (state.token.mint !== mint) return 'wrong_mint';
  if (state.token.owner !== owner) return 'wrong_owner';
  return null;
}

function creditIdentities(deltas: readonly Delta[], expected: ExpectedSetup): RootRefusal | null {
  for (const credit of expected.tokens) {
    const to = deltaAt(deltas, credit.to);
    if (!to.ok) return 'account_not_observed';
    if (!isUnopened(to.value.before)) {
      const before = tokenSide(to.value.before, credit.mint, expected.wallet);
      if (before !== null) return before;
    }
    const after = tokenSide(to.value.after, credit.mint, expected.wallet);
    if (after !== null) return after;
    if (credit.from === null) continue;
    const from = deltaAt(deltas, credit.from);
    if (!from.ok) return 'account_not_observed';
    const source = tokenSide(from.value.before, credit.mint, expected.main);
    if (source !== null) return source;
  }
  return null;
}

function creditLamports(deltas: readonly Delta[], expected: ExpectedSetup): RootRefusal | null {
  const gains = new Set<string>(expected.lamportGains.map((gain) => gain.address));
  for (const credit of expected.tokens) {
    if (gains.has(credit.to)) continue;
    const to = deltaAt(deltas, credit.to);
    if (!to.ok) return 'account_not_observed';
    if (to.value.lamports !== 0n) return 'unexpected_lamports';
  }
  return null;
}

function unlistedCreation(deltas: readonly Delta[], expected: ExpectedSetup): RootRefusal | null {
  const listed = new Set<string>(expected.createdTokenAccounts.map((created) => created.account));
  for (const delta of deltas) {
    if (!isUnopened(delta.before)) continue;
    if (delta.after === null) continue;
    if (delta.after.token === null) continue;
    if (listed.has(delta.address)) continue;
    return 'wrong_owner';
  }
  return null;
}

function allowed(expected: ExpectedSetup): Set<Address> {
  const addresses: Address[] = [expected.main];
  for (const gain of expected.lamportGains) addresses.push(gain.address);
  for (const credit of expected.tokens) {
    addresses.push(credit.to);
    if (credit.from !== null) addresses.push(credit.from);
  }
  for (const created of expected.createdTokenAccounts) addresses.push(created.account);
  return new Set(addresses);
}

export function checkSetup(
  deltas: readonly Delta[],
  expected: ExpectedSetup,
  fee: bigint,
): RootRefusal | null {
  const shape = gainShape(expected);
  if (shape !== null) return shape;
  const gained = gainSum(deltas, expected);
  if (!gained.ok) return gained.reason;
  const credits = tokenCredits(deltas, expected);
  if (credits !== null) return credits;
  const identities = creditIdentities(deltas, expected);
  if (identities !== null) return identities;
  const carried = creditLamports(deltas, expected);
  if (carried !== null) return carried;
  const unlisted = unlistedTokens(deltas, expected);
  if (unlisted !== null) return unlisted;
  const created = createdAccounts(deltas, expected);
  if (created !== null) return created;
  const births = unlistedCreation(deltas, expected);
  if (births !== null) return births;
  const config = configOwned(deltas, expected.config);
  if (config !== null) return config;
  const wallet = systemIfObserved(deltas, expected.wallet);
  if (wallet !== null) return wallet;
  const device = systemIfObserved(deltas, expected.device);
  if (device !== null) return device;
  const paid = payerBalance(deltas, expected.main, {
    gained: gained.value,
    fee,
    openRent: 0n,
    closed: 0n,
    solHome: 0n,
    released: 0n,
  });
  if (paid !== null) return paid;
  return outsideSet(deltas, allowed(expected));
}
