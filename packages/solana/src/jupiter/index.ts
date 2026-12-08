/**
 * `@voxsol/solana/jupiter`: the server-side client for Jupiter's Swap API
 * V2. Server only: package.json maps this entry to nothing under the
 * "browser" condition, so a browser bundle that imports it fails to build,
 * and `createJupiterClient` refuses to run where a `document` exists.
 * See README.md in this folder for the swap lifecycle.
 */
export { BUILD_ENGINE_LABEL, type Build, type BuildInstruction, type BuildRequest } from './build';
export {
  EXECUTE_TIMEOUT_MS,
  JUPITER_SWAP_BASE_URL,
  QUOTE_TIMEOUT_MS,
  createJupiterClient,
  type JupiterClient,
  type JupiterClientOptions,
} from './client';
export { systemClock, type Clock } from './clock';
export {
  JUPITER_ERROR_CODES,
  JupiterError,
  NOT_BUILDABLE_REASONS,
  type JupiterErrorCode,
  type NotBuildableReason,
} from './errors';
export {
  EXECUTE_FAILURES,
  EXECUTE_UNKNOWNS,
  describeOutcome,
  type ExecuteFailure,
  type ExecuteOutcome,
  type ExecuteUnknown,
  type ExecutedAmounts,
  type PendingLookup,
} from './execute-outcome';
export {
  CLAIM_TIMEOUT_MS,
  type ClaimExecution,
  type ExecutableOrder,
  type ExecuteRequest,
} from './execute-request';
export { MIN_SIGNING_MARGIN_MS, blocksLeft, msLeftOnQuote, type OrderExpiry } from './timing';
export {
  ORDER_ENGINE_LABEL,
  describeOrder,
  summarizeOrder,
  type Order,
  type OrderFacts,
} from './order-facts';
export {
  MAX_RECOUP_MULTIPLE,
  MAX_TOTAL_FEE_BPS,
  type RoutingFee,
  type TotalFee,
} from './order-fees';
export type { OrderRequest } from './order-request';
export { ROUTERS, type Router } from './order-schema';
export {
  JUPITER_GAS_SPONSOR,
  SIGNER_ROLES,
  type NetworkFees,
  type PaidBy,
  type OrderSigner,
  type SignerRole,
} from './order-signers';
export { MAX_SLIPPAGE_BPS, type BetaToken, type SwapRequest } from './pair';
export {
  DEFAULT_MAX_WAIT_MS,
  FREE_PLAN_INTERVAL_MS,
  createRateLimiter,
  type RateLimiter,
  type RateLimiterOptions,
} from './rate-limit';
export type { Transport, TransportRequest, TransportResponse } from './transport';
