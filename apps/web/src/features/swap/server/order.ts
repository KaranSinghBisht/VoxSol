import 'server-only';
import type { Address } from '@solana/kit';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import { JupiterError, describeOrder, type Order } from '@voxsol/solana/jupiter';
import { feeOverBound, feePercentOf } from '../bounds';
import type { OrderPayer, SwapErrorBody } from '../contract';
import type { SwapServerDeps } from './deps';
import type { Issue } from './result';

/**
 * Asking Jupiter for an order and holding it to what VoxSol can check and
 * follow (README, "Order kinds"): the user's wallet as taker and nothing
 * else (the client sends no fee, referral, payer or router option); a
 * router whose programs the browser check knows (Metis or JupiterZ: Dflow
 * and OKX are refused, `order_unsupported`); a fee payer that is the
 * wallet, Jupiter's gas sponsor or, on JupiterZ, the market maker; and a
 * total routing fee within the app's bound (`fee_too_high`, with the
 * figure).
 */

export interface SwapSpec {
  readonly wallet: Address;
  readonly from: TokenSymbol;
  readonly to: TokenSymbol;
  readonly amount: bigint;
}

/** The Jupiter client's refusals, as the swap routes name them. */
const ORDER_REFUSALS: Readonly<Partial<Record<JupiterError['code'], SwapErrorBody['error']>>> = {
  rate_limited: 'rate_limited',
  mint_not_allowed: 'order_unsupported',
  slippage_too_high: 'check_refused',
  integrator_fee: 'check_refused',
  unexplained_fee: 'check_refused',
  fee_unreadable: 'check_refused',
  fee_too_high: 'fee_too_high',
  unexpected_signer: 'order_unsupported',
  response_mismatch: 'check_refused',
  no_transaction: 'no_route',
  transaction_unreadable: 'check_refused',
  expiry_unreadable: 'order_unsupported',
};

/** What a JupiterError means for the user: one of the swap codes, never Jupiter's words. */
function refusalOf(error: JupiterError): SwapErrorBody['error'] {
  if (error.code === 'not_buildable') {
    if (error.reason === 'insufficient_funds') return 'insufficient_balance';
    if (error.reason === 'insufficient_sol') return 'fee_short';
    return 'no_route';
  }
  return ORDER_REFUSALS[error.code] ?? 'quote_unavailable';
}

/** Who pays the network fee, from the order's own first signer. */
export function payerOf(order: Order): OrderPayer {
  const role = order.facts.networkFees.signature.payer;
  if (role === 'taker') return 'wallet';
  return role === 'jupiter_gas_sponsor' ? 'jupiter' : 'market_maker';
}

/** Why an order is refused here though Jupiter's client took it, or null. */
function heldTo(order: Order): SwapErrorBody | null {
  const { router, routingFee } = order.facts;
  if (router !== 'metis' && router !== 'jupiterz') return { error: 'order_unsupported' };
  if (routingFee !== null && feeOverBound(routingFee.total.bps)) {
    const feePercent = feePercentOf(routingFee.total.bps);
    return feePercent === null ? { error: 'fee_too_high' } : { error: 'fee_too_high', feePercent };
  }
  return null;
}

/**
 * One /order for the spec, checked against the app's own rules. Jupiter's
 * errors become fixed codes (a 429 is `rate_limited`, any outage
 * `quote_unavailable`); the log line holds the order's fixed words only.
 */
export async function quoteSwap(
  deps: Pick<SwapServerDeps, 'jupiter' | 'log'>,
  spec: SwapSpec,
): Promise<Issue<Order>> {
  let order: Order;
  try {
    order = await deps.jupiter.order({
      inputMint: TOKENS[spec.from].mint,
      outputMint: TOKENS[spec.to].mint,
      amount: spec.amount,
      taker: spec.wallet,
    });
  } catch (error) {
    if (!(error instanceof JupiterError)) throw error;
    deps.log('swap.order_refused', { code: error.code });
    return { ok: false, body: { error: refusalOf(error) } };
  }
  const refused = heldTo(order);
  if (refused !== null) {
    deps.log('swap.order_held', { error: refused.error, order: describeOrder(order.facts) });
    return { ok: false, body: refused };
  }
  return { ok: true, value: order };
}
