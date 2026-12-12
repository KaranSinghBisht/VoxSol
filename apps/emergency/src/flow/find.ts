import type { Address } from '@solana/kit';
import { discoverAllowances, type ClassifiedAccount } from '@voxsol/allowance';
import { hasSpendableFunds, readBalances, type AllowanceBalances } from '../balances';
import {
  holdingFacts,
  rentSol,
  roleFact,
  stuckFacts,
  type HoldingFact,
  type RoleFact,
  type StuckFact,
} from '../facts';
import type { Chain } from '../chain/client';
import { fail, pass, type Check } from '../codes';
import { genesisDecision } from '../trust/genesis';

export interface AllowanceRow {
  readonly n: number;
  readonly config: Address;
  readonly data: Uint8Array;
  readonly rentClaimer: Address | null;
  readonly roles: readonly RoleFact[];
  readonly roleIds: readonly number[];
  readonly balances: AllowanceBalances | null;
  readonly holdings: readonly HoldingFact[];
  readonly stuck: readonly StuckFact[];
  readonly rent: string | null;
  readonly hasMoney: boolean;
  readonly unexpected: number;
}

export interface Found {
  readonly rows: readonly AllowanceRow[];
  readonly unreadable: number;
  /** Set when these rows are the chosen node's alone. */
  readonly soloOrigin?: string | null;
}

/** Stop is offered when a role other than the root is still on the allowance. */
export function offersStop(row: AllowanceRow): boolean {
  return row.roleIds.some((id) => id > 0);
}

function show(row: AllowanceRow): boolean {
  return (
    offersStop(row) ||
    row.hasMoney ||
    row.stuck.length > 0 ||
    row.unexpected > 0 ||
    row.balances === null
  );
}

function oursRow(
  account: Extract<ClassifiedAccount, { kind: 'ours' }>,
  balances: AllowanceBalances | null,
  unexpected: number,
): AllowanceRow {
  const roleIds = account.view.roles.map((role) => role.id);
  return {
    n: account.n,
    config: account.config,
    data: account.data,
    rentClaimer: account.rentClaimer,
    roles: account.view.roles.map(roleFact),
    roleIds,
    balances,
    holdings: balances === null ? [] : holdingFacts(balances),
    stuck: balances === null ? [] : stuckFacts(balances),
    rent: balances === null ? null : rentSol(balances),
    hasMoney: balances !== null && hasSpendableFunds(balances),
    unexpected,
  };
}

async function oneRow(
  account: Extract<ClassifiedAccount, { kind: 'ours' }>,
  session: Address,
  chain: Chain,
): Promise<AllowanceRow> {
  const read = await readBalances(account.config, session, {
    account: async (address) => {
      const snap = await chain.accounts([address]);
      if (snap === null || snap.accounts.length !== 1) throw new Error('short');
      return snap.accounts[0] ?? null;
    },
    accounts: async (addresses) => {
      const snap = await chain.accounts(addresses);
      if (snap === null) throw new Error('short');
      return snap;
    },
    rentExemption: async (dataLength) => {
      const rent = await chain.rent(dataLength);
      if (rent === null) throw new Error('rent');
      return rent;
    },
  });
  if (!read.ok) return oursRow(account, null, 0);
  return oursRow(account, read.balances, read.unexpected.length);
}

/** Discovers allowances and keeps each one that has roles, money, or a balance the page could not read. */
export async function findAllowances(session: Address, chain: Chain): Promise<Check<Found>> {
  let discovery;
  try {
    discovery = await discoverAllowances(session, (addresses) => {
      return chain.accounts(addresses).then((snap) => {
        if (snap === null) throw new Error('short');
        return snap;
      });
    });
  } catch {
    return fail('unavailable');
  }
  if (!discovery.ok) return fail('unavailable');
  const rows: AllowanceRow[] = [];
  let unreadable = 0;
  for (const account of discovery.accounts) {
    if (account.kind === 'unreadable') unreadable += 1;
    if (account.kind !== 'ours') continue;
    const row = await oneRow(account, session, chain);
    if (show(row)) rows.push(row);
  }
  return pass({ rows, unreadable });
}

function hex(data: Uint8Array): string {
  return [...data].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function moneyOf(row: AllowanceRow): string {
  if (row.balances === null) return 'unread';
  const tokens = row.balances.tokens.map((token) => `${token.mint}:${token.amount.toString()}`);
  const wrapped =
    row.balances.wrappedSol === null ? '' : row.balances.wrappedSol.lamports.toString();
  return `${row.balances.walletLamports.toString()}:${wrapped}:${tokens.join(',')}`;
}

function fingerprints(found: Found): string[] {
  return found.rows.map((row) => `${row.config}:${hex(row.data)}:${moneyOf(row)}`).sort();
}

/** Two reads agree when they show the same accounts, the same bytes, and the same money. */
export function discoveryAgrees(left: Found, right: Found): boolean {
  if (left.unreadable !== right.unreadable) return false;
  const a = fingerprints(left);
  const b = fingerprints(right);
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/** A disagreement is not an empty list. The allowance stays treated as on. */
export function confirmFound(chosen: Found, other: Found): Check<Found> {
  if (!discoveryAgrees(chosen, other)) return fail('unconfirmed');
  return pass(chosen);
}

/**
 * Shows the chosen node's rows when PublicNode is down or disagrees.
 * An empty list still needs agreement, so one node cannot say none were found.
 */
export function keepRows(chosen: Found, other: Found | null, origin: string): Check<Found> {
  if (other !== null && discoveryAgrees(chosen, other)) {
    return pass({ ...chosen, soloOrigin: null });
  }
  if (chosen.rows.length === 0) return fail('unconfirmed');
  return pass({ ...chosen, soloOrigin: origin });
}

/**
 * Checks the chosen node's genesis before any account read. PublicNode, when
 * it is asked, has to agree before an empty list stands. A failed or different
 * second read still shows the chosen node's rows.
 */
export async function findConfirmed(
  session: Address,
  chain: Chain,
  second: Chain | null,
  origin = '',
): Promise<Check<Found>> {
  const network = genesisDecision(await chain.genesis());
  if (!network.ok) return network;
  const found = await findAllowances(session, chain);
  if (!found.ok) return second === null ? found : fail('unconfirmed');
  if (second === null) return pass({ ...found.value, soloOrigin: null });
  const otherNetwork = genesisDecision(await second.genesis());
  if (!otherNetwork.ok) return keepRows(found.value, null, origin);
  const again = await findAllowances(session, second);
  if (!again.ok) return keepRows(found.value, null, origin);
  return keepRows(found.value, again.value, origin);
}
