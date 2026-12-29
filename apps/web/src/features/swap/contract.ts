import { SwapIntent, TOKEN_SYMBOLS } from '@voxsol/intents';
import { LANGUAGES } from '@voxsol/spoken-preview';
import * as z from 'zod';
import {
  DecimalFigure,
  EmptyRequest,
  PositiveU64String,
  ProposalId,
  SubmitRequest,
  U64String,
  WireTransaction,
} from '@/features/send/contract';
import { Base58Address, Base58Signature, IsoTime } from '@/features/signing/wire-fields';
import { TOKEN_WARNING_KEYS } from '@/features/token-policy/warnings';

export { EmptyRequest, ProposalId, SubmitRequest };

/**
 * POST /api/swaps/{id}/submit. `minOutputAmount` is the minimum the user
 * approved. It is recorded when it sits between the fresh floor and that
 * floor less the pair's drift, and the submit is refused otherwise. It is
 * required: the browser has sent it since 12 Dec 2026, and the fallback
 * for tabs loaded before then is gone.
 */
export const SwapSubmitRequest = z.strictObject({
  transaction: WireTransaction,
  minOutputAmount: PositiveU64String,
});
export type SwapSubmitRequest = z.infer<typeof SwapSubmitRequest>;

/**
 * The API contract for swaps from the main wallet, shared by the browser
 * and the server routes, in the shape of sends' (features/send/contract.ts):
 * JSON bodies, `{ "error": <code> }` with a fixed code and its status,
 * amounts as decimal strings of base units, addresses in base58,
 * transactions in base64, nothing cached.
 *
 * - POST /api/swaps: quote and plan a swap (PlanRequest, 201 PlanResponse).
 * - GET /api/swaps: the user's open swaps (200 OpenSwapsResponse).
 * - POST /api/swaps/{id}/transaction: a fresh quote for the same swap, the
 *   re-quote rule's (empty body, 200 RequoteResponse).
 * - POST /api/swaps/{id}/submit: the signed transaction and the approved
 *   minimum (SwapSubmitRequest, 200 SwapStatusResponse); handed to
 *   Jupiter's /execute at most once.
 * - GET /api/swaps/{id}: where the swap stands (200 SwapStatusResponse).
 * - POST /api/swaps/{id}/cancel: call it off while pending (200).
 *
 * The browser never takes the server's figures as its own: it builds the
 * approval from the user's input, bounds the quoted minimum with its own
 * oracle reading, checks the transaction on its own RPC and writes the
 * preview itself (features/swap/approval.ts).
 */

/** POST /api/swaps. `wallet` is the Privy session's; `language` the page's, for the stored preview. */
export const PlanRequest = z.strictObject({
  intent: SwapIntent,
  wallet: Base58Address,
  language: z.enum(LANGUAGES),
  /** Set when this plan approves one of the user's own asks. Absent otherwise. */
  requestId: z.uuid().optional(),
});
export type PlanRequest = z.input<typeof PlanRequest>;

/**
 * Who pays the transaction's network fee, which decides how a signed swap
 * is followed (README, "After the signature"): the wallet (its own
 * signature is the transaction's ID), Jupiter's gas sponsor (a "gasless"
 * order) or a JupiterZ market maker. The browser reads it from the
 * transaction itself and compares; it never takes this word for it.
 */
export const ORDER_PAYERS = ['wallet', 'jupiter', 'market_maker'] as const;
export type OrderPayer = (typeof ORDER_PAYERS)[number];

/** A fee rate in basis points as Jupiter states it: an exact decimal, such as "2" or "2.5". */
export const FeeBps = z.string().regex(/^(0|[1-9][0-9]{0,4})(\.[0-9]{1,6})?$/);

/** Jupiter's routing fee as the order states it: its mint, the total rate, and the amount when known. */
export const RoutingFeeFacts = z.object({
  mint: Base58Address,
  /** The whole rate the user bears: Jupiter's fee plus any gasless recoup. */
  bps: FeeBps,
  /** Base units of `mint`, when the rate is Jupiter's platform fee alone; null for a rate only. */
  amount: U64String.nullable(),
});
export type RoutingFeeFacts = z.output<typeof RoutingFeeFacts>;

/** What the server says the order is. The browser compares, never trusts. */
export const SwapFacts = z.object({
  from: z.enum(TOKEN_SYMBOLS),
  to: z.enum(TOKEN_SYMBOLS),
  /** Exactly this many base units of `from` are offered. */
  amount: PositiveU64String,
  /** Jupiter's quoted output, before slippage. */
  quoted: PositiveU64String,
  /** The least the order guarantees, as Jupiter states it. */
  minimum: PositiveU64String,
  routingFee: RoutingFeeFacts.nullable(),
  payer: z.enum(ORDER_PAYERS),
  /** Lamports the wallet pays in network fees, as the server's simulation saw them. */
  networkFee: U64String,
  /** Lamports the wallet puts into opening its own token accounts, as simulated. */
  accountDeposit: U64String,
  /** The venues the route passes through, for the sheet only: printable labels. */
  venues: z.array(z.string().regex(/^[\x20-\x7e]{1,64}$/)).max(8),
  /** An RFQ quote's own expiry; null on aggregator routes, which only the blockhash bounds. */
  quoteExpiresAt: IsoTime.nullable(),
});
export type SwapFacts = z.output<typeof SwapFacts>;
export type SwapFactsJson = z.input<typeof SwapFacts>;

const PositiveNumber = z.number().positive();

/** The valuation the cap used: the input in rupees, and the prices behind it (server estimates). */
export const SwapValuation = z.object({
  currency: z.literal('INR'),
  value: DecimalFigure,
  inrPerUsd: PositiveNumber,
  usdPrices: z.record(z.enum(TOKEN_SYMBOLS), PositiveNumber.nullable()),
  pricedAt: IsoTime,
});
export type SwapValuation = z.infer<typeof SwapValuation>;

/** POST /api/swaps, 201: a pending proposal and its unsigned transaction. */
export const PlanResponse = z.object({
  proposalId: ProposalId,
  transaction: WireTransaction,
  /** The last block height the server bounds the transaction's life at. The browser goes by its own. */
  lastValidBlockHeight: U64String,
  expiresAt: IsoTime,
  facts: SwapFacts,
  valuation: SwapValuation,
  /** The output token's warnings, as keys under "TokenWarning". */
  warnings: z.array(z.enum(TOKEN_WARNING_KEYS)).max(TOKEN_WARNING_KEYS.length),
});
export type PlanResponse = z.output<typeof PlanResponse>;
export type PlanResponseJson = z.input<typeof PlanResponse>;

/** POST /api/swaps/{id}/transaction, 200: a fresh quote for the same swap. */
export const RequoteResponse = z.object({
  transaction: WireTransaction,
  lastValidBlockHeight: U64String,
  facts: SwapFacts,
});
export type RequoteResponse = z.output<typeof RequoteResponse>;
export type RequoteResponseJson = z.input<typeof RequoteResponse>;

export const SWAP_STATUSES = [
  'pending',
  'approved',
  'submitted',
  'finalized',
  'failed',
  'expired',
  'cancelled',
] as const;
export type SwapStatus = (typeof SWAP_STATUSES)[number];

/**
 * Why a submitted swap failed: it landed and failed (only a fee was paid,
 * if the wallet paid it), it can no longer land and didn't, or a code this
 * version doesn't know.
 */
export const SWAP_FAILURES = ['transaction_failed', 'expired_unlanded', 'other'] as const;
export type SwapFailure = (typeof SWAP_FAILURES)[number];

/**
 * Where a swap stands. `signature` is the wallet's own, once submitted;
 * `transactionId` the transaction's ID when the server knows it (its fee
 * payer's signature, which is the wallet's when the wallet pays). Both are
 * the server's word: the browser follows its own signature on its own RPC.
 */
export const SwapStatusResponse = z.object({
  status: z.enum(SWAP_STATUSES),
  signature: Base58Signature.nullable(),
  transactionId: Base58Signature.nullable(),
  failure: z.enum(SWAP_FAILURES).nullable(),
});
export type SwapStatusResponse = z.output<typeof SwapStatusResponse>;
export type SwapStatusJson = z.input<typeof SwapStatusResponse>;

export const OPEN_SWAP_STATUSES = ['pending', 'approved', 'submitted'] as const;
export const MAX_OPEN_SWAPS = 10;

/** GET /api/swaps, one entry: a swap not yet settled, for a reload or another tab to pick up. */
export const OpenSwap = z.object({
  proposalId: ProposalId,
  status: z.enum(OPEN_SWAP_STATUSES),
  expiresAt: IsoTime,
  facts: z.object({
    from: z.enum(TOKEN_SYMBOLS),
    to: z.enum(TOKEN_SYMBOLS),
    amount: PositiveU64String,
  }),
  /** The prices its plan used, for the rupee figures on a reviewed sheet. */
  prices: z.object({
    usdPrices: z.record(z.enum(TOKEN_SYMBOLS), PositiveNumber.nullable()),
    inrPerUsd: PositiveNumber.nullable(),
  }),
  /** Once submitted: the wallet's signature. */
  signature: Base58Signature.nullable(),
  /** Once submitted: the claimed transaction's life bound, as stored. */
  lastValidBlockHeight: U64String.nullable(),
});
export type OpenSwap = z.output<typeof OpenSwap>;
export type OpenSwapJson = z.input<typeof OpenSwap>;

export const OpenSwapsResponse = z.object({ swaps: z.array(OpenSwap).max(MAX_OPEN_SWAPS) });
export type OpenSwapsResponse = z.output<typeof OpenSwapsResponse>;
export type OpenSwapsJson = z.input<typeof OpenSwapsResponse>;

/** Every error the swap routes may answer with, and its status. */
export const SWAP_ERRORS = {
  invalid_request: 400,
  unauthorized: 401,
  onboarding_required: 403,
  wrong_wallet: 403,
  proposal_not_found: 404,
  not_pending: 409,
  expired: 409,
  /** The signed transaction's quote or blockhash has run out, or is about to: ask for a fresh one. */
  blockhash_expired: 409,
  too_many_pending: 409,
  /** A send or swap of the user's is submitted and not yet final or failed. */
  action_in_flight: 409,
  reissue_limit: 409,
  amount_invalid: 422,
  /** An amount in rupees or dollars of a token not pegged to the dollar (SOL). */
  token_amount_required: 422,
  own_wallet_blocked: 422,
  /** Over the beta cap. The body carries `valueInr`. */
  over_cap: 422,
  /** It would spend into the 0.005 SOL reserve. The body carries `maxSol` when any can go. */
  sol_reserve: 422,
  fee_short: 422,
  insufficient_balance: 422,
  /** Jupiter's total fee is above the app's bound. The body carries `feePercent`. */
  fee_too_high: 422,
  /** An order of a kind VoxSol can't check or follow (README, "Order kinds"). */
  order_unsupported: 422,
  /** Jupiter found no route, or its quote couldn't be built for this wallet. */
  no_route: 422,
  simulation_failed: 422,
  check_refused: 422,
  /** Jupiter's order pays more in network fees than VoxSol allows for one swap. */
  network_fee_too_high: 422,
  transaction_mismatch: 422,
  /** The named ask is not this user's, or it is no longer waiting. */
  request_gone: 409,
  /** The ask was already answered, so paying it again would pay twice. */
  request_answered: 409,
  /** The ask ran out. The user can carry on with it themselves. */
  request_expired: 409,
  /** The operator has paused asks. The ask is still waiting, so the form keeps its id. */
  request_paused: 409,
  /** The plan is not the ask's typed intent, so nothing was linked. */
  request_mismatch: 422,
  signature_invalid: 422,
  too_many_this_hour: 429,
  rate_limited: 429,
  value_unknown: 502,
  screening_unavailable: 502,
  chain_unavailable: 502,
  /** Jupiter didn't answer usably. */
  quote_unavailable: 502,
  unavailable: 503,
} as const;
export type SwapError = keyof typeof SWAP_ERRORS;

export const SWAP_ERROR_CODES = Object.keys(SWAP_ERRORS) as [SwapError, ...SwapError[]];

/** An error answer, with a figure beside three of the codes. */
export const SwapErrorBody = z.object({
  error: z.enum(SWAP_ERROR_CODES),
  valueInr: DecimalFigure.optional(),
  maxSol: DecimalFigure.optional(),
  feePercent: DecimalFigure.optional(),
});
export type SwapErrorBody = z.infer<typeof SwapErrorBody>;
