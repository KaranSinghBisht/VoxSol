import type { Address } from '@solana/kit';
import {
  planSetup,
  type AllowancePreset,
  type PlannedTransaction,
  type SetupInput,
  type SetupStepRoles,
} from '@voxsol/allowance';
import {
  associatedTokenAddress,
  type AccountsSnapshot,
  type ObservationRpc,
} from '@voxsol/solana/observe';
import { ALLOWANCE_TOKENS } from '../constants';
import { allowanceId } from '../discover';
import { FRESH_PERMIT_MS, gateCode, type GateCode } from './constants';
import { compileExit, type CompiledExit } from './finalize';
import { journalAllows, type Journal } from './journal';
import type { Delay } from './journal-wait';
import { allowanceLock } from './lock';
import { issuePermit, type AllowancePermit } from './permit';
import { judgeSetup } from './setup-judge';
import { configReady, onChainConfig, pinReady, type SetupPin } from './setup-landed';
import {
  runSetupSimulation,
  setupAddresses,
  type SetupPassed,
  type SetupSimulateRequest,
} from './setup-simulate';
import { setupStaticCheck } from './setup-static';
import type { PermitSummary } from './summary';
import type { AllowanceChain } from './types';

/** What one read hands the setup gate. The input is the one the person approved. */
export interface SetupFacts {
  readonly session: Address;
  readonly input: SetupInput;
  readonly config: Address;
  /** Absent before the first step. The bytes the previous step left, after that. */
  readonly previousConfig: Uint8Array | null;
  /** The index the id was derived from. The gate derives it again and compares. */
  readonly n: number;
}

export interface SetupDeps {
  readonly chain: AllowanceChain;
  readonly observe: ObservationRpc;
  readonly now: () => number;
  readonly journal: Journal;
  readonly locks: LockManager | null | undefined;
  readonly userId: string;
  /** Read again for every step. A mismatch or an older slot refuses the step. */
  readonly pin: () => Promise<SetupPin>;
  /** The device key in the store now. Null, or a different address, refuses the step. */
  readonly deviceAddress: () => Promise<Address | null>;
  readonly delay?: Delay;
}

export type SetupResult =
  | { readonly ok: true; readonly permit: AllowancePermit; readonly configAfter: Uint8Array }
  | { readonly ok: false; readonly code: GateCode };

export interface CommitSetup {
  readonly facts: SetupFacts;
  readonly planned: PlannedTransaction;
  readonly step: number;
  readonly roles: SetupStepRoles;
  readonly continues: boolean;
  readonly preset: AllowancePreset;
  readonly wallet: Address;
  readonly deps: SetupDeps;
  readonly nowMs: number;
  /** The whole plan. Absent when a test commits one transaction by itself. */
  readonly planTransactions?: readonly PlannedTransaction[];
}

function rolesThrough(transactions: readonly PlannedTransaction[], step: number): SetupStepRoles {
  let trade = false;
  let pay = false;
  for (let index = 0; index <= step; index += 1) {
    const tx = transactions[index];
    if (tx === undefined) continue;
    for (const effect of tx.effects) {
      if (effect.kind !== 'add_role') continue;
      if (effect.role === 'trade') trade = true;
      if (effect.role === 'pay') pay = true;
    }
  }
  return { trade, pay };
}

async function sessionAccounts(session: Address): Promise<Address[]> {
  const accounts: Address[] = [];
  for (const token of ALLOWANCE_TOKENS) {
    accounts.push(await associatedTokenAddress(session, token.mint));
  }
  return accounts;
}

async function loadFacts(
  read: () => Promise<SetupFacts | null>,
): Promise<SetupFacts | 'chain_unavailable'> {
  try {
    const facts = await read();
    return facts ?? 'chain_unavailable';
  } catch {
    return 'chain_unavailable';
  }
}

async function snapshotOf(
  observe: ObservationRpc,
  addresses: readonly Address[],
): Promise<AccountsSnapshot | null> {
  try {
    const snapshot = await observe.getAccounts(addresses);
    return snapshot.accounts.length === addresses.length ? snapshot : null;
  } catch {
    return null;
  }
}

async function askPin(pin: SetupDeps['pin']): Promise<SetupPin | 'chain_unavailable'> {
  try {
    return await pin();
  } catch {
    return 'chain_unavailable';
  }
}

async function simulateRequest(
  input: CommitSetup,
  decoded: CompiledExit['decoded'],
  budget: SetupSimulateRequest['computeBudget'],
): Promise<SetupSimulateRequest> {
  return {
    transaction: decoded,
    computeBudget: budget,
    wallet: input.facts.session,
    userTokenAccounts: await sessionAccounts(input.facts.session),
    config: input.facts.config,
  };
}

function summaryOf(
  input: CommitSetup,
  exact: SetupPassed,
  fee: bigint,
  remaining: readonly number[],
): PermitSummary {
  return {
    operation: 'setup',
    config: input.facts.config,
    signer: input.facts.session,
    observed: exact.observed,
    feeLamports: fee,
    leftBehind: [],
    stuck: [],
    staleAtMs: input.nowMs + FRESH_PERMIT_MS,
    removedRoleIds: [],
    remainingRoleIds: remaining,
    rentTo: input.facts.session,
    continues: input.continues,
  };
}

async function permitOf(
  input: CommitSetup,
  compiled: CompiledExit,
  exact: SetupPassed,
  slot: bigint,
): Promise<SetupResult> {
  const judged = await judgeSetup({
    preset: input.preset,
    roles: input.roles,
    planned: input.planned,
    setup: input.facts.input,
    config: input.facts.config,
    wallet: input.wallet,
    exact,
    chain: input.deps.chain,
    step: input.step,
    planTransactions: input.planTransactions,
  });
  if (!judged.ok) return judged;
  return {
    ok: true,
    configAfter: Uint8Array.from(exact.configAfter),
    permit: issuePermit({
      summary: summaryOf(input, exact, judged.value.fee, judged.value.remainingRoleIds),
      wire: compiled.bytes,
      messageBytes: compiled.messageBytes,
      operation: 'setup',
      signer: input.facts.session,
      config: input.facts.config,
      now: input.deps.now,
      mintedAtMs: input.nowMs,
      lastValidBlockHeight: compiled.lastValidBlockHeight,
      chainSlot: slot,
    }),
  };
}

async function afterStatic(
  input: CommitSetup,
  compiled: CompiledExit,
  budget: SetupSimulateRequest['computeBudget'],
): Promise<SetupResult> {
  const request = await simulateRequest(input, compiled.decoded, budget);
  const addresses = setupAddresses(request);
  const snapshot = await snapshotOf(input.deps.observe, addresses);
  if (snapshot === null) return { ok: false, code: 'simulation_unavailable' };
  const onChain = onChainConfig(addresses, snapshot.accounts, input.facts.config);
  const landed = configReady(input.step, input.facts.previousConfig, onChain);
  if (landed !== null) return { ok: false, code: landed };
  const pin = await askPin(input.deps.pin);
  if (pin === 'chain_unavailable') return { ok: false, code: 'chain_unavailable' };
  const pinned = pinReady(pin, snapshot.slot);
  if (pinned !== null) return { ok: false, code: pinned };
  const exact = await runSetupSimulation(input.deps.observe, request, snapshot);
  if (!exact.ok) return { ok: false, code: gateCode(exact.reason) };
  return permitOf(input, compiled, exact.value, snapshot.slot);
}

async function commitBody(input: CommitSetup): Promise<SetupResult> {
  const compiled = await compileExit(input.planned, input.deps.chain);
  if (!compiled.ok) return compiled;
  const checked = setupStaticCheck(compiled.value.decoded, input.facts.session);
  if (!checked.ok) return { ok: false, code: checked.code };
  return afterStatic(input, compiled.value, checked.budget);
}

function sameId(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

async function setupIdentity(facts: SetupFacts, deps: SetupDeps): Promise<GateCode | null> {
  try {
    const id = await allowanceId(facts.session, facts.n);
    if (!sameId(id, facts.input.id)) return 'invalid_input';
  } catch {
    return 'invalid_input';
  }
  try {
    const device = await deps.deviceAddress();
    if (device === null || device !== facts.input.device) return 'device_key';
  } catch {
    return 'device_key';
  }
  return null;
}

async function runCommit(input: CommitSetup): Promise<SetupResult> {
  try {
    return await commitBody(input);
  } catch {
    return { ok: false, code: 'malformed_transaction' };
  }
}

async function withGuard(deps: SetupDeps, body: () => Promise<SetupResult>): Promise<SetupResult> {
  const allowed = await journalAllows(deps.journal, deps.userId, 'setup', deps.delay);
  if (!allowed.ok) return { ok: false, code: allowed.code };
  const locked = await allowanceLock(deps.locks, deps.userId, body);
  if (!locked.ok) return { ok: false, code: locked.code };
  return locked.value;
}

/**
 * One planned setup transaction, after the static checks. The journal and
 * the lock are taken here, so a direct call cannot skip them. A test calls
 * it with a transaction the planner did not build, so an extra instruction
 * is refused here and not only by planning again.
 */
export async function commitSetup(input: CommitSetup): Promise<SetupResult> {
  return withGuard(input.deps, () => runCommit(input));
}

async function fromPlan(facts: SetupFacts, step: number, deps: SetupDeps): Promise<SetupResult> {
  if (!Number.isInteger(step) || step < 0) return { ok: false, code: 'invalid_input' };
  const identity = await setupIdentity(facts, deps);
  if (identity !== null) return { ok: false, code: identity };
  const planned = await planSetup(facts.input);
  if (!planned.ok) return { ok: false, code: gateCode(planned.refusal.code) };
  const tx = planned.value.transactions[step];
  if (tx === undefined) return { ok: false, code: 'invalid_input' };
  return runCommit({
    facts,
    planned: tx,
    step,
    roles: rolesThrough(planned.value.transactions, step),
    continues: step + 1 < planned.value.transactions.length,
    preset: planned.value.preset,
    wallet: planned.value.accounts.wallet,
    deps,
    nowMs: deps.now(),
    planTransactions: planned.value.transactions,
  });
}

async function inside(
  read: () => Promise<SetupFacts | null>,
  step: number,
  deps: SetupDeps,
): Promise<SetupResult> {
  const facts = await loadFacts(read);
  if (typeof facts === 'string') return { ok: false, code: facts };
  if (!Number.isFinite(deps.now())) return { ok: false, code: 'invalid_input' };
  if (facts.session !== facts.input.main) return { ok: false, code: 'fee_payer' };
  try {
    return await fromPlan(facts, step, deps);
  } catch {
    return { ok: false, code: 'malformed_transaction' };
  }
}

/**
 * One setup transaction, in order. A journal that cannot be read, or that
 * still holds a signature, refuses before the lock. The lock is held only
 * while this step is checked, not across the passkey.
 */
export async function gateSetupStep(
  read: () => Promise<SetupFacts | null>,
  step: number,
  deps: SetupDeps,
): Promise<SetupResult> {
  return withGuard(deps, () => inside(read, step, deps));
}
