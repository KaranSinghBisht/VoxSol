import 'server-only';
import type { Order } from '@voxsol/solana/jupiter';
import type { ObservedChange } from '@voxsol/solana/observe';
import { checkTransaction, type RefusalReason, type SwapApproval } from '@voxsol/solana/verify';
import { messageHashOf } from '@/features/send/server/issue';
import { ceilBps, SWAP_DEPOSIT_CEILING, SWAP_FEE_CEILING } from '../bounds';
import type { SwapErrorBody, SwapFactsJson } from '../contract';
import type { IssuedSwap, SwapServerDeps } from './deps';
import { payerOf, type SwapSpec } from './order';
import { fromChain } from './result';

/**
 * The server runs the browser's own check on Jupiter's transaction before
 * storing or offering it (packages/solana/src/verify): the same allowlist,
 * signers, Jupiter's on-chain floor bound to the quoted minimum, and a
 * simulation on the server's RPC. The browser checks it again from scratch
 * on its own connection; this only keeps a bad order from being stored.
 */

/** Blocks added to the server's bound on a transaction's life, as the browser adds (LIFE_LAG_BLOCKS). */
const LIFE_MARGIN_BLOCKS = 75n;

/** An order the server checked, ready to store and hand to the browser. */
export interface CheckedOrder {
  readonly order: Order;
  readonly observed: ObservedChange;
  readonly issued: IssuedSwap;
  readonly facts: SwapFactsJson;
}

/** A refused order also says whether another may well pass (ANOTHER_MAY_PASS). */
export type OrderCheck =
  | { readonly ok: true; readonly value: CheckedOrder }
  | { readonly ok: false; readonly body: SwapErrorBody; readonly another: boolean };

/** Refusals of what Jupiter picked for this order: its exchanges, its priority fee, the moment. */
const ANOTHER_MAY_PASS: ReadonlySet<RefusalReason> = new Set([
  'fee_too_high',
  'instruction_not_allowed',
  'program_not_allowed',
  'simulation_failed',
  'state_changed',
]);

function approvalOf(spec: SwapSpec, order: Order): SwapApproval | null {
  const fee = order.facts.routingFee;
  const maxRoutingFeeBps = fee === null ? 0 : ceilBps(fee.total.bps);
  if (maxRoutingFeeBps === null) return null;
  return {
    kind: 'swap',
    wallet: spec.wallet,
    input: { token: spec.from, maxAmount: spec.amount },
    output: { token: spec.to, minAmount: order.facts.output.minimum },
    maxFeesAndTips: SWAP_FEE_CEILING,
    maxAccountDeposit: SWAP_DEPOSIT_CEILING,
    maxRoutingFeeBps,
  };
}

function refusalBody(reason: RefusalReason): SwapErrorBody {
  if (reason === 'simulation_unavailable' || reason === 'lookup_table_unavailable') {
    return { error: 'chain_unavailable' };
  }
  if (reason === 'simulation_failed' || reason === 'state_changed') {
    return { error: 'simulation_failed' };
  }
  if (reason === 'sol_reserve') return { error: 'sol_reserve' };
  if (reason === 'fee_too_high') return { error: 'network_fee_too_high' };
  if (reason === 'program_not_allowed' || reason === 'instruction_not_allowed') {
    return { error: 'order_unsupported' };
  }
  return { error: 'check_refused' };
}

function factsOf(order: Order, observed: ObservedChange, spec: SwapSpec): SwapFactsJson {
  const { facts } = order;
  const fee = facts.routingFee;
  const fees = observed.fee.paidByUser ? observed.fee.base + observed.fee.priority : 0n;
  const expires = facts.expiry.expiresAtMs;
  return {
    from: spec.from,
    to: spec.to,
    amount: spec.amount.toString(),
    quoted: facts.output.quoted.toString(),
    minimum: facts.output.minimum.toString(),
    routingFee:
      fee === null
        ? null
        : {
            mint: fee.mint,
            bps: fee.total.bps,
            amount: fee.total.kind === 'amount' ? fee.total.amount.toString() : null,
          },
    payer: payerOf(order),
    networkFee: fees.toString(),
    accountDeposit: observed.deposits.intoOwnAccounts.toString(),
    venues: facts.venues.slice(0, 8),
    quoteExpiresAt: expires === null ? null : new Date(expires).toISOString(),
  };
}

/**
 * The bound on the transaction's life the server records: the later of
 * Jupiter's stated last valid height and the server's own newest
 * blockhash's (read after the order, so the order's blockhash is no newer)
 * plus a margin. Never Jupiter's word alone: status proves "never landed"
 * only past it.
 */
async function lifeBound(deps: SwapServerDeps, order: Order): Promise<bigint> {
  const latest = await fromChain(() => deps.chain.latestBlockhash());
  const own = latest.lastValidBlockHeight + LIFE_MARGIN_BLOCKS;
  const stated = order.facts.expiry.lastValidBlockHeight;
  return stated !== null && stated > own ? stated : own;
}

/** Checks the order's transaction on the server's RPC and reads what it does. */
export async function checkOrder(
  deps: SwapServerDeps,
  spec: SwapSpec,
  order: Order,
): Promise<OrderCheck> {
  const approval = approvalOf(spec, order);
  if (approval === null) return { ok: false, body: { error: 'check_refused' }, another: false };
  const checked = await checkTransaction(order.transaction, approval, {
    loadLookupTables: deps.chain.loadLookupTables,
    rpc: deps.chain.observation,
  });
  if (!checked.ok) {
    const { reason } = checked;
    // Always worth a line, and only ever a fixed code: a refusal nobody sees is how swaps stay broken.
    deps.log('swap.server_check_refused', { reason });
    return { ok: false, body: refusalBody(reason), another: ANOTHER_MAY_PASS.has(reason) };
  }
  const { observed, transaction } = checked.value;
  const facts = factsOf(order, observed, spec);
  const issued: IssuedSwap = {
    messageHash: await messageHashOf(transaction.messageBytes),
    lastValidBlockHeight: await lifeBound(deps, order),
    networkFee: BigInt(facts.networkFee),
    accountDeposit: observed.deposits.intoOwnAccounts,
    orderRequestId: order.facts.requestId,
    minOutput: order.facts.output.minimum,
    quoteLastValidBlockHeight: order.facts.expiry.lastValidBlockHeight,
  };
  return { ok: true, value: { order, observed, issued, facts } };
}
