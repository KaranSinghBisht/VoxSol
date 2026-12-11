import { checkSwapRequest, queryString, type SwapRequest } from './pair';

/** The routers whose transactions the browser's check can't read, so it would refuse them. */
const UNREADABLE_ROUTERS = 'dflow,okx';

/**
 * GET /swap/v2/order takes the pair, the exact input, the taker and the
 * routers to leave out: Dflow and OKX, which VoxSol's check can't read, won
 * about a quarter of small swaps on 11 Dec 2026, and every one of those was
 * refused after the fact. Metis and JupiterZ still compete, and gasless
 * orders still come. Every other optional parameter is left out on purpose:
 * - `referralAccount`, `referralFee`: no VoxSol fee, ever.
 * - `payer`: no server fee payer; Jupiter's own gasless mode still applies.
 * - `slippageBps`: Jupiter's estimator (RTSE) sets it, and the response's
 *   minimum output is what the user hears and approves.
 * - `receiver`: the output goes to the taker.
 * - priority fee, tip and DEX options: Jupiter chooses better than we would.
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
    excludeRouters: UNREADABLE_ROUTERS,
  });
}
