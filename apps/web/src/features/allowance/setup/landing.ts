import type { Address } from '@solana/kit';
import {
  discoverAllowances,
  matchesPreset,
  type AllowancePreset,
  type ClassifiedAccount,
} from '@voxsol/allowance';
import { hasSpendableFunds, readBalances } from '../balances';
import type { BrowserChain } from '@/features/chain/browser-chain';
import {
  allowanceJournal,
  type Journal,
  type JournalEntry,
  type JournalRead,
} from '../gate/journal';
import type { SentAllowance } from '../gate/types';
import { LIFE_LAG_BLOCKS } from '@/features/send/send-state';
import { openPresetStore } from '../presets';
import { startedHere } from '../started-here';
import { balancesRead, discoveryRead } from './chain-reads';
import { followUntilSettled, waitMs } from './follow-step';
import { rescanLanding } from './landing-view';
import { markPaid } from '../spend/offer-post';
import { finalHold } from '../spend/offer-send';
import {
  accountsLanding,
  resumeLanding,
  type LandingAccount,
  type ResumeJournal,
  type ResumeLanding,
  type ResumeScan,
} from './resume';

/** The next permission's number while an account has only ever had its owner's. The chain never reuses one. */
const OWNER_ONLY = 1;

export interface LandingDeps {
  readonly journal: () => Promise<JournalRead>;
  readonly follow: () => Promise<void>;
  readonly scan: () => Promise<ResumeScan | 'failed'>;
}

/**
 * Only a setup step's own row says a setup is unsettled. A payment can keep
 * its row after it landed, until the server has recorded it, and an exit's
 * row belongs to the exit card.
 */
function journalKind(read: JournalRead): ResumeJournal {
  if (read.status === 'empty') return 'empty';
  if (read.status === 'corrupt') return 'corrupt';
  return read.entries.some((entry) => entry.operation === 'setup') ? 'unresolved' : 'empty';
}

/**
 * The journal is read and followed before the scan is trusted. An unresolved
 * setup row stays on the exits even when the scan would say the allowance is
 * ready.
 */
export async function settleLanding(deps: LandingDeps): Promise<ResumeLanding | 'quiet'> {
  let read = await deps.journal();
  if (read.status !== 'empty') {
    await deps.follow();
    read = await deps.journal();
  }
  const scan = await deps.scan();
  if (scan === 'failed') return 'quiet';
  return resumeLanding(journalKind(read), scan);
}

function sentOf(entry: JournalEntry): SentAllowance {
  return {
    signature: entry.signature,
    operation: entry.operation,
    config: entry.config,
    signedWire: entry.signedWire,
    lifeBound: entry.lastValidBlockHeight + LIFE_LAG_BLOCKS,
  };
}

async function followJournal(
  chain: BrowserChain,
  journal: Journal,
  userId: string,
  live: () => boolean,
): Promise<void> {
  const read = await journal.get(userId);
  if (read.status !== 'ok') return;
  let spent = false;
  for (const entry of read.entries) {
    if (!live()) return;
    const verdict = await followUntilSettled(chain, sentOf(entry), journal, waitMs, live, (sent) =>
      finalHold(markPaid, sent.signature, new AbortController().signal),
    );
    if (verdict !== 'stopped') spent ||= entry.operation === 'pay' || entry.operation === 'trade';
  }
  // Its own card read what is in the allowance before this payment ended.
  if (spent) rescanLanding();
}

async function storedPreset(userId: string): Promise<AllowancePreset | null | 'failed'> {
  try {
    const row = await (await openPresetStore()).get(userId);
    return row?.preset ?? null;
  } catch {
    return 'failed';
  }
}

function oursOf(
  accounts: readonly ClassifiedAccount[],
): Extract<ClassifiedAccount, { kind: 'ours' }>[] {
  const ours: Extract<ClassifiedAccount, { kind: 'ours' }>[] = [];
  for (const account of accounts) {
    if (account.kind === 'ours') ours.push(account);
  }
  return ours;
}

async function moneyOf(
  chain: BrowserChain,
  wallet: Address,
  account: Extract<ClassifiedAccount, { kind: 'ours' }>,
): Promise<boolean | 'failed'> {
  if (account.hasRoles) return false;
  const balances = await readBalances(account.config, wallet, balancesRead(chain));
  if (!balances.ok) return 'failed';
  return hasSpendableFunds(balances.balances);
}

async function landingRow(
  chain: BrowserChain,
  wallet: Address,
  preset: AllowancePreset | null,
  started: readonly Address[],
  account: Extract<ClassifiedAccount, { kind: 'ours' }>,
): Promise<LandingAccount | 'failed'> {
  const hasMoney = await moneyOf(chain, wallet, account);
  if (hasMoney === 'failed') return 'failed';
  const matched = preset !== null && (await matchesPreset(account.view, preset)).ok;
  return {
    hasRoles: account.hasRoles,
    hasMoney,
    matches: matched,
    stopped: !account.hasRoles && account.view.nextRoleId > OWNER_ONLY,
    started: started.includes(account.config),
  };
}

async function scanKind(
  chain: BrowserChain,
  wallet: Address,
  userId: string,
  journal: Journal,
): Promise<ResumeScan | 'failed'> {
  const started = await startedHere(userId, () => journal.get(userId));
  if (started === 'failed') return 'failed';
  const preset = await storedPreset(userId);
  if (preset === 'failed') return 'failed';
  const discovery = await discoverAllowances(wallet, discoveryRead(chain));
  if (!discovery.ok) return 'failed';
  const rows: LandingAccount[] = [];
  for (const account of oursOf(discovery.accounts)) {
    const row = await landingRow(chain, wallet, preset, started, account);
    if (row === 'failed') return 'failed';
    rows.push(row);
  }
  return accountsLanding(rows);
}

/** Follows anything still in the journal, then scans. A thrown read is a quiet failure. */
export async function loadLanding(
  chain: BrowserChain,
  userId: string,
  wallet: Address,
  live: () => boolean,
): Promise<ResumeLanding | 'quiet'> {
  try {
    const journal = allowanceJournal();
    return await settleLanding({
      journal: () => journal.get(userId),
      follow: () => followJournal(chain, journal, userId, live),
      scan: () => scanKind(chain, wallet, userId, journal),
    });
  } catch {
    return 'quiet';
  }
}
