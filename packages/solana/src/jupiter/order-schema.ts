import * as z from 'zod';
import { Lamports, Rate, RequestId, U64String, base64Up } from './primitives';

/**
 * The 200 answer of GET /swap/v2/order, as documented on 7 Dec 2026 at
 * https://developers.jup.ag/docs/api-reference/swap/order.md and
 * https://developers.jup.ag/docs/swap/order-and-execute.md
 *
 * Only the fields VoxSol reads are declared; anything else is ignored.
 * Addresses are checked where they are used, so a field we don't depend on
 * can't fail the whole answer. Amounts become bigints.
 */

/** The routers that compete on /order. */
export const ROUTERS = ['metis', 'jupiterz', 'dflow', 'okx'] as const;
export type Router = (typeof ROUTERS)[number];

/** A route step. Only the venue label is read, for the swap screen. */
const RouteStep = z.object({ swapInfo: z.object({ label: z.string() }) });

/**
 * Jupiter's own platform fee: the "routing fee" every preview shows. The
 * docs give an `amount`, and on 11 Dec 2026 the live API sent none.
 */
const PlatformFee = z.object({
  amount: U64String.optional(),
  feeBps: Rate,
  feeMint: z.string().optional(),
});

/** A v0 transaction is at most 1,232 bytes; v1 (refused) up to 4,096. */
const MAX_TRANSACTION_BYTES = 4096;

export const OrderResponse = z.object({
  /** "ultra" without optional parameters, "manual" with them. */
  mode: z.string().optional(),
  inputMint: z.string(),
  outputMint: z.string(),
  inAmount: U64String,
  /** The expected output before slippage. */
  outAmount: U64String,
  /** The minimum output after slippage, which the transaction enforces. */
  otherAmountThreshold: U64String,
  swapMode: z.string(),
  slippageBps: Rate.optional(),
  routePlan: z.array(RouteStep).max(64).optional(),
  /** Set only when a referral (integrator) fee applies. VoxSol never sets one. */
  referralAccount: z.string().nullish(),
  feeMint: z.string().optional(),
  /** The total fee rate: Jupiter's platform fee plus extras "such as" gasless recoup. */
  feeBps: Rate,
  platformFee: PlatformFee.nullish(),
  /** Who pays the signature fee, the priority fee (tips included) and rent, and how much. */
  signatureFeePayer: z.string().nullish(),
  signatureFeeLamports: Lamports.optional(),
  prioritizationFeePayer: z.string().nullish(),
  prioritizationFeeLamports: Lamports.optional(),
  rentFeePayer: z.string().nullish(),
  rentFeeLamports: Lamports.optional(),
  router: z.enum(ROUTERS),
  transactionVersion: z.union([z.literal(0), z.literal(1)]).optional(),
  /** Base64. Null without a taker; "" when the router priced but could not build. */
  transaction: base64Up(MAX_TRANSACTION_BYTES).nullable(),
  /** The block height after which an aggregator transaction can no longer land. */
  lastValidBlockHeight: U64String.optional(),
  gasless: z.boolean().optional(),
  requestId: RequestId,
  taker: z.string().nullish(),
  /** RFQ (JupiterZ) only: the market maker and its quote's expiry. */
  maker: z.string().nullish(),
  expireAt: z.string().max(64).optional(),
  /** Present when `transaction` is "": read together with `router`. */
  errorCode: z.number().int().optional(),
});

export type OrderResponse = z.infer<typeof OrderResponse>;
