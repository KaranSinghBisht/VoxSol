import { checkSwapRequest, queryString, type SwapRequest } from './pair';

/**
 * GET /swap/v2/order takes the pair, the exact input and the taker, and
 * VoxSol sends nothing else. Every optional parameter is left out on purpose:
 * - `referralAccount`, `referralFee`: no VoxSol fee, ever.
 * - `payer`: no server fee payer; Jupiter's own gasless mode still applies.
 * - `slippageBps`: Jupiter's estimator (RTSE) sets it, and the response's
 *   minimum output is what the user hears and approves.
 * - `receiver`: the output goes to the taker.
 * - priority fee, tip, router and DEX options: leaving them out keeps the
 *   order in "ultra" mode with every router competing.
 * - `maxSupportedTransactionVersion`: its default, "0", returns v0, which
 *   every wallet signs.
 */
export type OrderRequest = SwapRequest;

/** The query for /order. Throws JupiterError for a request VoxSol must not send. */
export function orderQuery(request: OrderRequest): string {
  checkSwapRequest(request);
  return queryString({
    inputMint: request.inputMint,
    outputMint: request.outputMint,
    amount: request.amount.toString(),
    taker: request.taker,
  });
}
