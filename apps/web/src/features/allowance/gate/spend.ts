import type { Address } from '@solana/kit';
import {
  findAssociatedTokenAccount,
  planPay,
  planTrade,
  type ExpectedAllowanceTransaction,
} from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import { ALLOWANCE_TOKENS } from '../constants';
import { canSpend, type SpendAnswer, type SpendIntent } from '../spend/can-spend';
import { DEVICE_COMPUTE, DEVICE_MAX_PRIORITY_FEE_LAMPORTS } from '../spend/constants';
import { gateCode, type GateCode } from './constants';
import { payShown, tradeShown } from './spend-figures';
import { finishSpend } from './spend-finish';
import { openSpend, refuseClaim, type OpenedSpend } from './spend-open';
import { payeeCode } from './spend-payee';
import type {
  PayAsk,
  RouteInstruction,
  SpendDeps,
  SpendLoaded,
  SpendRefusal,
  SpendResult,
  TradeAsk,
} from './spend-types';

function fromAnswer(answer: Extract<SpendAnswer, { ok: false }>): SpendRefusal {
  return {
    ok: false,
    code: answer.reason,
    left: answer.left,
    risesAt: answer.risesAt,
    held: answer.held,
    have: answer.have,
    need: answer.need,
  };
}

function snapshotOf(loaded: SpendLoaded, unfinished: boolean) {
  return {
    view: loaded.view,
    preset: loaded.preset,
    balances: loaded.balances,
    feeLamports: loaded.feeLamports,
    unfinished,
  };
}

function tokenOf(mint: Address) {
  return ALLOWANCE_TOKENS.find((token) => token.mint === mint);
}

async function spendable(loaded: SpendLoaded, intent: SpendIntent): Promise<SpendRefusal | null> {
  const answer = await canSpend(snapshotOf(loaded, false), intent);
  return answer.ok ? null : fromAnswer(answer);
}

/** The opened account has no pay role. This is not the check inside canSpend. */
export function openedWithoutPayRole(roleId: number | null): 'not_a_contact' | null {
  return roleId === null ? 'not_a_contact' : null;
}

/** A null account after a null code is still no payee. payeeCode's own null check is separate. */
export function unreadPayee(code: GateCode | null, before: RawAccount | null): GateCode | null {
  if (code !== null) return code;
  return before === null ? 'payee_no_account' : null;
}

function claimOf(roleId: number, claimedRole: number | undefined): SpendRefusal | null {
  const code = refuseClaim(roleId, claimedRole);
  return code === null ? null : { ok: false, code };
}

async function readPayee(
  deps: SpendDeps,
  ask: PayAsk,
): Promise<
  { readonly ok: true; readonly at: Address; readonly before: RawAccount } | SpendRefusal
> {
  const at = await findAssociatedTokenAccount(ask.contact, ask.mint);
  const read = await deps.chain.getAccounts([at]);
  if (read === null || read.accounts.length !== 1) return { ok: false, code: 'chain_unavailable' };
  const before = read.accounts[0] ?? null;
  const code = unreadPayee(payeeCode(before, ask.contact, ask.mint), before);
  if (code !== null || before === null) return { ok: false, code: code ?? 'payee_no_account' };
  return { ok: true, at, before };
}

async function payPermit(
  deps: SpendDeps,
  loaded: SpendLoaded,
  ask: PayAsk,
  roleId: number,
  decimals: number,
  payee: { readonly at: Address; readonly before: RawAccount },
): Promise<SpendResult> {
  const planned = await planPay({
    config: loaded.config,
    device: loaded.device,
    roleId,
    mint: ask.mint,
    decimals,
    contact: ask.contact,
    amount: ask.amount,
    computeBudget: DEVICE_COMPUTE,
  });
  if (!planned.ok) return { ok: false, code: gateCode(planned.refusal.code) };
  const expected: ExpectedAllowanceTransaction = {
    config: loaded.config,
    device: loaded.device,
    roleId,
    maxPriorityFeeLamports: DEVICE_MAX_PRIORITY_FEE_LAMPORTS,
    kind: 'pay',
    mint: ask.mint,
    decimals,
    contact: ask.contact,
    amount: ask.amount,
  };
  return finishSpend({
    chain: deps.chain,
    loaded,
    now: deps.now,
    operation: 'pay',
    planned: planned.value,
    expected,
    shown: payShown(loaded, { ...ask, roleId, destination: payee.at }),
    payee: { before: payee.before, at: payee.at, contact: ask.contact, mint: ask.mint },
  });
}

/** A payment from the allowance. The role id is the one `matchesPreset` found. */
export async function gatePay(deps: SpendDeps, ask: PayAsk): Promise<SpendResult> {
  const opened = await openSpend(deps, 'pay');
  if (!opened.ok) return opened;
  const roleId = opened.roles.pay;
  const missing = openedWithoutPayRole(roleId);
  if (missing !== null || roleId === null) return { ok: false, code: missing ?? 'not_a_contact' };
  const claim = claimOf(roleId, ask.claimedRole);
  if (claim !== null) return claim;
  const token = tokenOf(ask.mint);
  if (token === undefined) return { ok: false, code: 'token_not_covered' };
  // The person, the token and the limits come before the account read.
  const money = await spendable(opened.loaded, {
    kind: 'pay',
    contact: ask.contact,
    mint: ask.mint,
    amount: ask.amount,
    payee: { exists: true },
  });
  if (money !== null) return money;
  const payee = await readPayee(deps, ask);
  if (!payee.ok) return payee;
  return payPermit(deps, opened.loaded, ask, roleId, token.decimals, payee);
}

function copyInstruction(ix: RouteInstruction) {
  return {
    programAddress: ix.programAddress,
    accounts: ix.accounts.map((account) => ({
      address: account.address,
      isSigner: account.isSigner,
      isWritable: account.isWritable,
    })),
    data: ix.data,
  };
}

function copyTables(tables: TradeAsk['addressLookupTables']) {
  return Object.fromEntries(Object.entries(tables).map(([at, held]) => [at, [...held]]));
}

async function tradePermit(
  deps: SpendDeps,
  opened: OpenedSpend,
  ask: TradeAsk,
  roleId: number,
): Promise<SpendResult> {
  const planned = await planTrade({
    config: opened.loaded.config,
    device: opened.loaded.device,
    roleId,
    quote: {
      inputMint: ask.inputMint,
      outputMint: ask.outputMint,
      inAmount: ask.amount,
      minOutAmount: ask.minimum,
    },
    instructions: {
      setup: ask.instructions.setup.map(copyInstruction),
      swap: copyInstruction(ask.instructions.swap),
      cleanup: ask.instructions.cleanup === null ? null : copyInstruction(ask.instructions.cleanup),
      other: ask.instructions.other.map(copyInstruction),
    },
    addressLookupTables: copyTables(ask.addressLookupTables),
    computeBudget: DEVICE_COMPUTE,
  });
  if (!planned.ok) return { ok: false, code: gateCode(planned.refusal.code) };
  const expected: ExpectedAllowanceTransaction = {
    config: opened.loaded.config,
    device: opened.loaded.device,
    roleId,
    maxPriorityFeeLamports: DEVICE_MAX_PRIORITY_FEE_LAMPORTS,
    kind: 'trade',
    inputMint: ask.inputMint,
    outputMint: ask.outputMint,
    maxInAmount: ask.amount,
    minOutAmount: ask.minimum,
  };
  return finishSpend({
    chain: deps.chain,
    loaded: opened.loaded,
    now: deps.now,
    operation: 'trade',
    planned: planned.value,
    expected,
    shown: tradeShown(opened.loaded, { ...ask, roleId }),
  });
}

/** A swap from the allowance. Jupiter's route is the only instruction the caller brings. */
export async function gateTrade(deps: SpendDeps, ask: TradeAsk): Promise<SpendResult> {
  const opened = await openSpend(deps, 'trade');
  if (!opened.ok) return opened;
  const claim = claimOf(opened.roles.trade, ask.claimedRole);
  if (claim !== null) return claim;
  if (tokenOf(ask.inputMint) === undefined || tokenOf(ask.outputMint) === undefined) {
    return { ok: false, code: 'token_not_covered' };
  }
  const money = await spendable(opened.loaded, {
    kind: 'trade',
    inputMint: ask.inputMint,
    outputMint: ask.outputMint,
    amount: ask.amount,
  });
  if (money !== null) return money;
  return tradePermit(deps, opened, ask, opened.roles.trade);
}
