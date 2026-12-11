import { JupiterError, type NotBuildableReason } from './errors';
import { orderExpiry } from './order-expiry';
import { routingFee, type RoutingFee } from './order-fees';
import type { OrderResponse, Router } from './order-schema';
import { sureMinimum } from './order-minimum';
import { orderSigners, type NetworkFees, type OrderSigner } from './order-signers';
import { checkQuotedSwap, type CheckedSwap, type SwapRequest } from './pair';
import { deepFreeze, venueLabels } from './primitives';
import { decodeTransaction } from './signers';
import type { OrderExpiry } from './timing';

/**
 * The license (clause 2.3) requires the API used to be named on screen:
 * "Jupiter Ultra" for /order, "Metis" for anything else.
 * https://developers.jup.ag/docs/legal/sdk-api-license-agreement.md
 */
export const ORDER_ENGINE_LABEL = 'Jupiter Ultra';

/** What the rest of the app needs from an /order answer, all of it stated by Jupiter or the transaction. */
export interface OrderFacts extends CheckedSwap {
  /** Pass to /execute. */
  readonly requestId: string;
  readonly engine: typeof ORDER_ENGINE_LABEL;
  /** Which router won the quote: metis, jupiterz (RFQ market makers), dflow or okx. */
  readonly router: Router;
  /** "ultra" when no optional parameter changed routing; VoxSol leaves two routers out, so "manual". */
  readonly mode: 'ultra' | 'manual' | null;
  readonly taker: string;
  /** Jupiter's stated slippage in basis points, an exact decimal; the minimum output is what binds. */
  readonly slippageBps: string | null;
  /** Jupiter's own fee, shown in every preview; null only when no rate applies. */
  readonly routingFee: RoutingFee | null;
  /** The venues the route passed through, such as "Raydium CLMM". */
  readonly venues: readonly string[];
  /** Who pays the signature fee, priority fees and tips, and rent, in lamports. */
  readonly networkFees: NetworkFees;
  /** Every required signer, the taker included, in transaction order. */
  readonly signers: readonly OrderSigner[];
  /** The RFQ market maker among the signers, if any. */
  readonly marketMaker: { readonly address: string; readonly alreadySigned: boolean } | null;
  readonly expiry: OrderExpiry;
}

export interface Order {
  readonly facts: OrderFacts;
  /** The base64 v0 transaction for the taker to sign, after the browser check. */
  readonly transaction: string;
}

/**
 * Turns a parsed /order answer into facts, checking it against the request.
 * Throws a JupiterError for anything VoxSol must not show or sign: a mint
 * outside the beta list, another pair, amount or taker, a minimum too far
 * below the quote, an integrator or unexplained fee, a signer or payer
 * nobody can identify, an unreadable expiry or transaction.
 */
export function summarizeOrder(
  response: OrderResponse,
  request: SwapRequest,
  receivedAtMs: number,
): Order {
  const swap = checkQuotedSwap(response, request);
  const stated = response.taker ?? null;
  if (stated !== null && stated !== request.taker) {
    throw new JupiterError('response_mismatch', { detail: 'another taker' });
  }
  const transaction = builtTransaction(response);
  const { signers, networkFees } = orderSigners(decodeTransaction(transaction), {
    ...response,
    taker: request.taker,
  });
  const fee = routingFee(response, swap, networkFees);
  const facts: OrderFacts = {
    input: swap.input,
    output: { ...swap.output, minimum: sureMinimum(swap.output.minimum, response.router, fee) },
    requestId: response.requestId,
    engine: ORDER_ENGINE_LABEL,
    router: response.router,
    mode: response.mode === 'ultra' || response.mode === 'manual' ? response.mode : null,
    taker: request.taker,
    slippageBps: response.slippageBps ?? null,
    routingFee: fee,
    venues: venueLabels((response.routePlan ?? []).map((step) => step.swapInfo.label)),
    networkFees,
    signers,
    marketMaker: marketMakerOf(signers),
    expiry: orderExpiry(response, receivedAtMs),
  };
  return deepFreeze({ facts, transaction });
}

/** The transaction to sign, or why there is none. */
function builtTransaction(response: OrderResponse): string {
  if (response.transaction === null) {
    throw new JupiterError('no_transaction', { detail: 'quote only' });
  }
  if (response.transaction === '') {
    const reason = notBuildableReason(response.router, response.errorCode);
    throw new JupiterError('not_buildable', { detail: reason, reason });
  }
  if (response.transactionVersion !== undefined && response.transactionVersion !== 0) {
    throw new JupiterError('transaction_unreadable', { detail: 'not version 0' });
  }
  return response.transaction;
}

/** Jupiter's /order error codes mean different things per router, so both are read. */
export function notBuildableReason(
  router: Router,
  errorCode: number | undefined,
): NotBuildableReason {
  if (errorCode === 1) return 'insufficient_funds';
  if (router === 'jupiterz') {
    if (errorCode === 2) return 'missing_token_account';
    if (errorCode === 3) return 'quote_unbuildable';
    return 'unknown';
  }
  if (errorCode === 2) return 'insufficient_sol';
  if (errorCode === 3) return 'below_gasless_minimum';
  return 'unknown';
}

function marketMakerOf(signers: readonly OrderSigner[]): OrderFacts['marketMaker'] {
  const maker = signers.find((signer) => signer.role === 'market_maker');
  return maker === undefined
    ? null
    : { address: maker.address, alreadySigned: maker.alreadySigned };
}

/**
 * An order in fixed words, safe to log: the router and mode, who pays the
 * network fee, whether it is gasless, the signers' roles and whether the
 * routing fee's total is an amount or only a rate. Never an address, signature, amount or
 * request ID. Such as "order metis ultra fee_payer=taker gasless=false
 * signers=taker fee=amount".
 */
export function describeOrder(facts: OrderFacts): string {
  const signers = facts.signers.map((signer) => signer.role).join(',');
  const { routingFee: fee } = facts;
  const feeWord = fee === null ? 'none' : fee.total.kind;
  const { signature, gasless } = facts.networkFees;
  return [
    `order ${facts.router} ${facts.mode ?? 'unstated'}`,
    `fee_payer=${signature.payer} gasless=${String(gasless)}`,
    `signers=${signers} fee=${feeWord}`,
  ].join(' ');
}
