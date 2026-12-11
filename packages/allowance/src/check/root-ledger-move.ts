// Stop and Move home, including the one transaction that does both.
// Stop moves no tokens: lamports leave the config account and arrive at the
// rent claimer, and the main wallet pays one fee. A stop releases more than
// zero lamports. Move home moves each listed token to the main wallet's own
// account, sends closed accounts' lamports home, and leaves the wallet
// address at or above its rent minimum.
// Wrapped SOL unwrapped to the main wallet is a close, not a token credit:
// the token program delivers lamports, and no wrapped-SOL account of the
// main wallet gains tokens. A wrapped-SOL close is native, and the lamports
// before the close are strictly more than the token amount: the difference
// is the rent the token program keeps in the account.

import type { Address } from '@solana/kit';
import { isUnopened, type AccountState, type TokenAccountState } from '@voxsol/solana/observe';

import { TOKEN_PROGRAM_ADDRESS, WRAPPED_SOL_MINT } from '../presets';
import { deltaAt, holdsUnseenData, outsideSet, payerBalance, type Delta } from './root-balance';
import type {
  ExpectedHome,
  ExpectedStop,
  ExpectedStopAndHome,
  HomeMovement,
} from './root-expected';
import { passes, refuse, type RootChecked, type RootRefusal } from './root-refusals';

type Move = ExpectedHome | ExpectedStopAndHome;

function releasedOf(deltas: readonly Delta[], config: Address): RootChecked<bigint> {
  const found = deltaAt(deltas, config);
  if (!found.ok) return refuse('account_not_observed');
  const { before, after } = found.value;
  if (before === null) return refuse('account_not_observed');
  if (after === null) return refuse('account_not_observed');
  const released = before.lamports - after.lamports;
  if (released < 0n) return refuse('unexpected_lamports');
  return passes(released);
}

function rentShare(
  deltas: readonly Delta[],
  main: Address,
  claimer: Address,
  released: bigint,
): RootChecked<bigint> {
  if (claimer === main) return passes(released);
  const found = deltaAt(deltas, claimer);
  if (!found.ok) return refuse('account_not_observed');
  // It is in the operation's set, so its contents would go unchecked.
  if (holdsUnseenData(found.value.before)) return refuse('authority_changed');
  if (holdsUnseenData(found.value.after)) return refuse('authority_changed');
  if (found.value.lamports !== released) return refuse('unexpected_lamports');
  return passes(0n);
}

function noTokens(deltas: readonly Delta[]): RootRefusal | null {
  const moved = deltas.some((delta) => delta.tokens !== 0n);
  if (moved) return 'unexpected_tokens';
  return null;
}

function closeHeld(
  account: Address,
  lamports: bigint,
  token: TokenAccountState,
  mint: Address,
  home: HomeMovement,
): RootRefusal | null {
  if (mint === WRAPPED_SOL_MINT) {
    if (!token.isNative) return 'wrong_amount';
    if (lamports <= token.amount) return 'wrong_amount';
    return null;
  }
  if (token.amount === 0n) return null;
  const move = home.tokens.find((item) => item.from === account);
  if (move === undefined) return 'unexpected_tokens';
  if (move.amount !== token.amount) return 'unexpected_tokens';
  return null;
}

function closedLamports(deltas: readonly Delta[], home: HomeMovement): RootChecked<bigint> {
  let sum = 0n;
  const seen = new Set<string>();
  for (const close of home.closes) {
    if (seen.has(close.account)) return refuse('invalid_expected');
    seen.add(close.account);
    const found = deltaAt(deltas, close.account);
    if (!found.ok) return refuse('account_not_observed');
    const delta = found.value;
    if (delta.after !== null) return refuse('not_closed');
    const token = delta.before?.token ?? null;
    if (token === null) return refuse('wrong_owner');
    if (token.owner !== home.wallet) return refuse('wrong_owner');
    if (token.mint !== close.mint) return refuse('wrong_mint');
    const held = closeHeld(close.account, delta.before?.lamports ?? 0n, token, close.mint, home);
    if (held !== null) return refuse(held);
    sum += delta.before?.lamports ?? 0n;
  }
  return passes(sum);
}

function tokenLeg(state: AccountState | null, mint: Address, owner: Address): RootRefusal | null {
  if (state === null) return 'account_not_observed';
  if (state.programOwner !== TOKEN_PROGRAM_ADDRESS) return 'wrong_owner';
  if (state.token === null) return 'wrong_owner';
  if (state.token.mint !== mint) return 'wrong_mint';
  if (state.token.owner !== owner) return 'wrong_owner';
  return null;
}

function openExisting(
  delta: Delta,
  main: Address,
  mint: Address,
  rentLamports: bigint,
): RootChecked<bigint> {
  if (rentLamports !== 0n) return refuse('wrong_amount');
  if (delta.lamports !== 0n) return refuse('unexpected_lamports');
  const beforeLeg = tokenLeg(delta.before, mint, main);
  if (beforeLeg !== null) return refuse(beforeLeg);
  const afterLeg = tokenLeg(delta.after, mint, main);
  if (afterLeg !== null) return refuse(afterLeg);
  return passes(0n);
}

function openCreated(
  delta: Delta,
  main: Address,
  mint: Address,
  rentLamports: bigint,
): RootChecked<bigint> {
  const after = delta.after;
  if (after === null) return refuse('wrong_owner');
  if (delta.lamports !== rentLamports) return refuse('wrong_amount');
  const leg = tokenLeg(after, mint, main);
  if (leg !== null) return refuse(leg);
  const token = after.token;
  if (token === null) return refuse('wrong_owner');
  if (token.delegate !== null) return refuse('authority_changed');
  if (token.closeAuthority !== null) return refuse('authority_changed');
  return passes(rentLamports);
}

function oneOpen(
  delta: Delta,
  main: Address,
  mint: Address,
  rentLamports: bigint,
): RootChecked<bigint> {
  if (isUnopened(delta.before)) return openCreated(delta, main, mint, rentLamports);
  return openExisting(delta, main, mint, rentLamports);
}

function openedRent(deltas: readonly Delta[], home: HomeMovement): RootChecked<bigint> {
  let rent = 0n;
  const seen = new Set<string>();
  for (const open of home.opens) {
    if (seen.has(open.account)) return refuse('invalid_expected');
    seen.add(open.account);
    const found = deltaAt(deltas, open.account);
    if (!found.ok) return refuse('account_not_observed');
    const added = oneOpen(found.value, home.main, open.mint, open.rentLamports);
    if (!added.ok) return added;
    rent += added.value;
  }
  return passes(rent);
}

function moveIdentity(
  from: Delta,
  to: Delta,
  home: HomeMovement,
  mint: Address,
): RootRefusal | null {
  const source = tokenLeg(from.before, mint, home.wallet);
  if (source !== null) return source;
  if (!isUnopened(to.before)) {
    const prior = tokenLeg(to.before, mint, home.main);
    if (prior !== null) return prior;
  }
  return tokenLeg(to.after, mint, home.main);
}

function movedTokens(deltas: readonly Delta[], home: HomeMovement): RootRefusal | null {
  const seen = new Set<string>();
  for (const move of home.tokens) {
    if (seen.has(move.from)) return 'invalid_expected';
    if (seen.has(move.to)) return 'invalid_expected';
    seen.add(move.from);
    seen.add(move.to);
    const from = deltaAt(deltas, move.from);
    if (!from.ok) return 'account_not_observed';
    const to = deltaAt(deltas, move.to);
    if (!to.ok) return 'account_not_observed';
    if (from.value.tokens !== -move.amount) return 'wrong_amount';
    if (to.value.tokens !== move.amount) return 'wrong_amount';
    const identity = moveIdentity(from.value, to.value, home, move.mint);
    if (identity !== null) return identity;
  }
  return null;
}

function listedTokens(deltas: readonly Delta[], home: HomeMovement): RootRefusal | null {
  const explained = new Set<string>([
    ...home.tokens.flatMap((move) => [move.from, move.to]),
    ...home.closes.map((close) => close.account),
  ]);
  for (const delta of deltas) {
    if (delta.tokens === 0n) continue;
    if (explained.has(delta.address)) continue;
    return 'unexpected_tokens';
  }
  return null;
}

function walletHome(deltas: readonly Delta[], home: HomeMovement): RootRefusal | null {
  const found = deltaAt(deltas, home.wallet);
  if (!found.ok) return 'account_not_observed';
  const { before, after } = found.value;
  if (before === null) return 'account_not_observed';
  if (after === null) return 'account_not_observed';
  // A home that leaves this SOL alone isn't what put it below a rent that rose since.
  const belowRent = home.solHome > 0n && after.lamports < home.rentExemptMinimum;
  if (belowRent) return 'wallet_below_rent';
  if (found.value.lamports !== -home.solHome) return 'wrong_amount';
  return null;
}

function legLamports(deltas: readonly Delta[], home: HomeMovement): RootRefusal | null {
  const special = new Set<string>([
    home.main,
    home.wallet,
    ...home.closes.map((close) => close.account),
    ...home.opens.map((open) => open.account),
  ]);
  for (const move of home.tokens) {
    const drifted = driftedLeg(deltas, special, move.from);
    if (drifted !== null) return drifted;
    const other = driftedLeg(deltas, special, move.to);
    if (other !== null) return other;
  }
  return null;
}

function driftedLeg(
  deltas: readonly Delta[],
  special: ReadonlySet<string>,
  account: Address,
): RootRefusal | null {
  const found = deltas.find((delta) => delta.address === account);
  if (special.has(account)) return null;
  if (found === undefined) return null;
  if (found.lamports !== 0n) return 'unexpected_lamports';
  return null;
}

function configForMove(deltas: readonly Delta[], expected: Move): RootChecked<bigint> {
  const released = releasedOf(deltas, expected.config);
  if (!released.ok) return released;
  if (expected.kind === 'home') {
    if (released.value !== 0n) return refuse('unexpected_lamports');
  }
  if (expected.kind === 'stop_and_home') {
    if (released.value === 0n) return refuse('unexpected_lamports');
  }
  return released;
}

function moveShare(
  deltas: readonly Delta[],
  expected: Move,
  released: bigint,
): RootChecked<bigint> {
  if (expected.kind === 'home') return passes(0n);
  return rentShare(deltas, expected.main, expected.rentClaimer, released);
}

function moveAllowed(expected: Move): Set<Address> {
  const addresses: Address[] = [
    expected.main,
    expected.wallet,
    expected.config,
    ...expected.tokens.flatMap((move) => [move.from, move.to]),
    ...expected.closes.map((close) => close.account),
    ...expected.opens.map((open) => open.account),
  ];
  if (expected.kind === 'stop_and_home') addresses.push(expected.rentClaimer);
  return new Set(addresses);
}

export function checkStop(
  deltas: readonly Delta[],
  expected: ExpectedStop,
  fee: bigint,
): RootRefusal | null {
  const released = releasedOf(deltas, expected.config);
  if (!released.ok) return released.reason;
  if (released.value === 0n) return 'unexpected_lamports';
  const tokens = noTokens(deltas);
  if (tokens !== null) return tokens;
  const share = rentShare(deltas, expected.main, expected.rentClaimer, released.value);
  if (!share.ok) return share.reason;
  const paid = payerBalance(deltas, expected.main, {
    gained: 0n,
    fee,
    openRent: 0n,
    closed: 0n,
    solHome: 0n,
    released: share.value,
  });
  if (paid !== null) return paid;
  const allowed = new Set<Address>([expected.config, expected.main, expected.rentClaimer]);
  return outsideSet(deltas, allowed);
}

export function checkMove(
  deltas: readonly Delta[],
  expected: Move,
  fee: bigint,
): RootRefusal | null {
  const closed = closedLamports(deltas, expected);
  if (!closed.ok) return closed.reason;
  const opened = openedRent(deltas, expected);
  if (!opened.ok) return opened.reason;
  const moved = movedTokens(deltas, expected);
  if (moved !== null) return moved;
  const listed = listedTokens(deltas, expected);
  if (listed !== null) return listed;
  const config = configForMove(deltas, expected);
  if (!config.ok) return config.reason;
  const wallet = walletHome(deltas, expected);
  if (wallet !== null) return wallet;
  const legs = legLamports(deltas, expected);
  if (legs !== null) return legs;
  const share = moveShare(deltas, expected, config.value);
  if (!share.ok) return share.reason;
  const paid = payerBalance(deltas, expected.main, {
    gained: 0n,
    fee,
    openRent: opened.value,
    closed: closed.value,
    solHome: expected.solHome,
    released: share.value,
  });
  if (paid !== null) return paid;
  return outsideSet(deltas, moveAllowed(expected));
}
