import { SendIntent, TOKEN_SYMBOLS, U64_MAX } from '@voxsol/intents';
import { LANGUAGES } from '@voxsol/spoken-preview';
import * as z from 'zod';
import { MAX_CHANGE_NUMBER } from '@/features/contacts/contract';
import { Base58Address, Base58Signature, IsoTime } from '@/features/signing/wire-fields';
import { TOKEN_WARNING_KEYS } from '@/features/token-policy/warnings';

/**
 * The API contract for sending to a contact, shared by the browser and the
 * server routes. Every body is JSON; every error is `{ "error": <code> }`
 * with one of the fixed codes in SEND_ERRORS and its status (two codes add
 * a figure for the message, see SendErrorBody); nothing is cached.
 * Amounts are decimal strings of base units (lamports for SOL), never JSON
 * numbers; addresses are base58; transactions are base64.
 *
 * The routes, all for the signed-in user only, each user's proposals only:
 *
 * - POST /api/sends: plan a send (PlanRequest, 201 PlanResponse). Refused
 *   with `send_in_flight` while one of the user's sends is submitted and
 *   not yet final or failed.
 * - GET /api/sends: the user's open sends (200 OpenSendsResponse), so a
 *   page that reloads, or another tab, picks a send up where it is.
 * - POST /api/sends/{id}/transaction: a fresh transaction for the same
 *   proposal, when the blockhash of the last one is about to expire
 *   (empty body, 200 ReissueResponse).
 * - POST /api/sends/{id}/submit: the signed transaction (SubmitRequest,
 *   200 SendStatusResponse). A second submit sends nothing and reports.
 * - GET /api/sends/{id}: where the send stands (200 SendStatusResponse).
 * - POST /api/sends/{id}/cancel: call it off while pending (empty body,
 *   200 SendStatusResponse).
 *
 * The server's answers are never shown as words: the browser rebuilds the
 * approval from its own inputs, checks the transaction on its own RPC
 * connection and writes the preview itself (features/send/approval.ts).
 */

/** A proposal's ID: our own UUID, as the path's `{id}`. */
export const ProposalId = z.uuid();

const U64_DIGITS = /^(0|[1-9][0-9]{0,19})$/;

/** Base units as a decimal string, 0 to the u64 maximum. */
export const U64String = z
  .string()
  .regex(U64_DIGITS)
  .refine((text) => BigInt(text) <= U64_MAX);

/** Base units as a decimal string, 1 to the u64 maximum. */
export const PositiveU64String = U64String.refine((text) => text !== '0');

/** A decimal figure for a message, such as rupees "18500.00" or SOL "0.994995". */
export const DecimalFigure = z.string().regex(/^(0|[1-9][0-9]{0,24})(\.[0-9]{1,18})?$/);

/** Canonical base64: groups of four, padding only at the end. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** A wire transaction: at most 1,232 bytes, so at most 1,644 base64 characters. */
export const WireTransaction = z.string().min(4).max(1644).regex(BASE64);

/**
 * POST /api/sends. The intent is the user's own (typed in the form, or
 * read from a command by parseCommand in the browser; no model in this
 * flow). `wallet` is the Privy session's wallet; the server refuses one
 * that isn't the user's stored wallet. `bookChange` is the number of the
 * address book change the browser verified and took the contact from; the
 * server refuses with `book_mismatch` when its own book is at another one.
 * `language` is the page's, for the preview the server stores.
 */
export const PlanRequest = z.strictObject({
  intent: SendIntent,
  wallet: Base58Address,
  bookChange: z.number().int().min(1).max(MAX_CHANGE_NUMBER),
  language: z.enum(LANGUAGES),
  /** Set when this plan approves one of the user's own asks. Absent otherwise. */
  requestId: z.uuid().optional(),
});
export type PlanRequest = z.input<typeof PlanRequest>;

/** What the server built, as it says. The browser compares, never trusts. */
export const SendFacts = z.object({
  token: z.enum(TOKEN_SYMBOLS),
  mint: Base58Address,
  /** Exactly this many base units leave. */
  amount: PositiveU64String,
  recipient: Base58Address,
  /** Whether the transaction opens the recipient's account for the token. */
  opensAccount: z.boolean(),
  /** Lamports that open it, as the server's simulation saw them; "0" when none. */
  accountDeposit: U64String,
  /** The network fee in lamports: the base fee plus the priority fee. */
  networkFee: U64String,
});
export type SendFacts = z.output<typeof SendFacts>;
/** The facts as the server writes them, before the browser's parse brands the addresses. */
export type SendFactsJson = z.input<typeof SendFacts>;

/** A price or rate a working feed gives: a positive, finite number. */
const PositiveNumber = z.number().positive();

/**
 * The valuation the server used for the beta cap and for an amount typed
 * in rupees or dollars. Rupees for every user: the cap is in rupees, and so
 * is the spoken preview today (PROGRESS.md follow-up). Prices are US
 * dollars per whole token, null where none was known.
 */
export const SendValuation = z.object({
  currency: z.literal('INR'),
  /** The send's value in rupees, to the paisa. */
  value: DecimalFigure,
  inrPerUsd: PositiveNumber,
  usdPrices: z.record(z.enum(TOKEN_SYMBOLS), PositiveNumber.nullable()),
  pricedAt: IsoTime,
});
export type SendValuation = z.infer<typeof SendValuation>;

/** POST /api/sends, 201: a pending proposal and its unsigned transaction. */
export const PlanResponse = z.object({
  proposalId: ProposalId,
  transaction: WireTransaction,
  /** The last block height the transaction can land at. */
  lastValidBlockHeight: U64String,
  /** When the proposal stops accepting an approval (10 minutes, by the database's clock). */
  expiresAt: IsoTime,
  facts: SendFacts,
  valuation: SendValuation,
  /** The token's warnings, as keys under "TokenWarning". The browser shows its own. */
  warnings: z.array(z.enum(TOKEN_WARNING_KEYS)).max(TOKEN_WARNING_KEYS.length),
});
export type PlanResponse = z.output<typeof PlanResponse>;
export type PlanResponseJson = z.input<typeof PlanResponse>;

/** POST /api/sends/{id}/transaction, 200: the same send with a fresh blockhash. */
export const ReissueResponse = z.object({
  transaction: WireTransaction,
  lastValidBlockHeight: U64String,
  facts: SendFacts,
});
export type ReissueResponse = z.output<typeof ReissueResponse>;
export type ReissueResponseJson = z.input<typeof ReissueResponse>;

/** POST /api/sends/{id}/transaction and /cancel: an empty JSON object, as the browser posts it. */
export const EmptyRequest = z.strictObject({});

/** POST /api/sends/{id}/submit: the transaction the wallet signed, whole. */
export const SubmitRequest = z.strictObject({ transaction: WireTransaction });
export type SubmitRequest = z.infer<typeof SubmitRequest>;

/** A proposal's statuses, as @voxsol/db stores them. */
export const SEND_STATUSES = [
  'pending',
  'approved',
  'submitted',
  'finalized',
  'failed',
  'expired',
  'cancelled',
] as const;
export type SendStatus = (typeof SEND_STATUSES)[number];

/**
 * Why a submitted send failed:
 * - rejected: the RPC refused the transaction before forwarding it; nothing left the wallet;
 * - expired_unlanded: its blockhash expired before it landed; nothing left the wallet;
 * - transaction_failed: it landed and failed; only the network fee was paid;
 * - other: a failure code this version doesn't know.
 */
export const SEND_FAILURES = [
  'rejected',
  'expired_unlanded',
  'transaction_failed',
  'other',
] as const;
export type SendFailure = (typeof SEND_FAILURES)[number];

/** Where a send stands. `signature` once submitted; `failure` once failed. */
export const SendStatusResponse = z.object({
  status: z.enum(SEND_STATUSES),
  signature: Base58Signature.nullable(),
  failure: z.enum(SEND_FAILURES).nullable(),
});
export type SendStatusResponse = z.output<typeof SendStatusResponse>;
export type SendStatusJson = z.input<typeof SendStatusResponse>;

/** The statuses of a send not yet settled: still to approve, or sent and not yet final or failed. */
export const OPEN_SEND_STATUSES = ['pending', 'approved', 'submitted'] as const;

/** At most this many open sends are listed, newest first: 3 can be pending, and few submitted. */
export const MAX_OPEN_SENDS = 10;

/** Prices as a plan used them: dollars per whole token and rupees per dollar, null where unknown. */
const PlanPrices = z.object({
  usdPrices: z.record(z.enum(TOKEN_SYMBOLS), PositiveNumber.nullable()),
  inrPerUsd: PositiveNumber.nullable(),
});

/**
 * GET /api/sends, one entry: a send of the user's not yet settled, for a
 * page that reloaded, or another tab, to pick up. The facts are the
 * proposal's own. A pending or approved one is offered to review (the
 * browser fetches a fresh transaction and checks it again from scratch,
 * with an approval built from the verified book as always) or to cancel. A
 * submitted one carries the claimed transaction's signature and last valid
 * height; the browser follows it on its own RPC.
 */
export const OpenSend = z.object({
  proposalId: ProposalId,
  status: z.enum(OPEN_SEND_STATUSES),
  expiresAt: IsoTime,
  facts: SendFacts.pick({ token: true, amount: true, recipient: true }),
  /** The prices its plan used, for the rupee figures on a reviewed sheet. Compared under the bands. */
  prices: PlanPrices,
  /** Once submitted: the claimed transaction's signature. */
  signature: Base58Signature.nullable(),
  /** Once submitted: the claimed transaction's last valid block height. */
  lastValidBlockHeight: U64String.nullable(),
});
export type OpenSend = z.output<typeof OpenSend>;
export type OpenSendJson = z.input<typeof OpenSend>;

/** GET /api/sends, 200: the user's open sends, newest first. */
export const OpenSendsResponse = z.object({ sends: z.array(OpenSend).max(MAX_OPEN_SENDS) });
export type OpenSendsResponse = z.output<typeof OpenSendsResponse>;
export type OpenSendsJson = z.input<typeof OpenSendsResponse>;

/** Every error the send routes may answer with, and its status. */
export const SEND_ERRORS = {
  /** The body isn't JSON or doesn't match, or the path's ID isn't a UUID. */
  invalid_request: 400,
  /** No valid access token. */
  unauthorized: 401,
  /** The user hasn't confirmed first use yet. */
  onboarding_required: 403,
  /** `wallet` is not the user's stored wallet, or the user has none yet. */
  wrong_wallet: 403,
  /** No proposal of this user's with this ID. */
  proposal_not_found: 404,
  /** The server's address book is at another change than the one posted. Reload it. */
  book_mismatch: 409,
  /** The server's book has no usable contact by this name. */
  unknown_contact: 409,
  /** The proposal's contact was removed or changed since it was planned. */
  contact_changed: 409,
  /** The proposal is no longer pending (or, to submit, approved). */
  not_pending: 409,
  /** The proposal's 10 minutes are over. */
  expired: 409,
  /** The signed transaction's blockhash has expired or is about to: ask for a fresh one. */
  blockhash_expired: 409,
  /** Three proposals are already pending. */
  too_many_pending: 409,
  /**
   * Plan, or a submit's claim: a send or swap of the user's is submitted and
   * not yet final or failed. Follow it first.
   */
  send_in_flight: 409,
  /** This proposal has had as many fresh transactions as it may. */
  reissue_limit: 409,
  /** The amount isn't one the token can hold: zero, too precise or too large. */
  amount_invalid: 422,
  /** An amount in rupees or dollars of a token not pegged to the dollar (SOL): give it in the token. */
  token_amount_required: 422,
  /** Screening lists the user's own wallet. */
  own_wallet_blocked: 422,
  /** Screening lists the recipient or the token account it would be paid into. */
  recipient_blocked: 422,
  /** The recipient is not a wallet: a program, a token account, the sender, or off the curve. */
  recipient_invalid: 422,
  /** Over the beta cap. The body carries `valueInr`. */
  over_cap: 422,
  /** It would spend into the 0.005 SOL reserve. The body carries `maxSol` when any can go. */
  sol_reserve: 422,
  /** The wallet can't pay the network fee. */
  fee_short: 422,
  /** Not enough of the token. */
  insufficient_balance: 422,
  /**
   * SOL to an address nobody has used, less than the network opens an account
   * with. The body carries `minSol`.
   */
  new_wallet_minimum: 422,
  /** The server's simulation of the transaction failed. */
  simulation_failed: 422,
  /** The server's own check refused the transaction it built. */
  check_refused: 422,
  /** Submit: not a transaction this server issued for this proposal. */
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
  /** Submit: the wallet's signature is missing or doesn't verify. */
  signature_invalid: 422,
  /** Ten proposals were made in the last hour. */
  too_many_this_hour: 429,
  /** Too many requests; Retry-After says when to come back. */
  rate_limited: 429,
  /** No usable price or exchange rate, so the beta cap can't be checked. */
  value_unknown: 502,
  /** No current sanctions list, so screening can't say. */
  screening_unavailable: 502,
  /** The server's Solana RPC didn't answer usably. */
  chain_unavailable: 502,
  /** The server can't serve sends now, such as with no database yet. */
  unavailable: 503,
} as const;
export type SendError = keyof typeof SEND_ERRORS;

export const SEND_ERROR_CODES = Object.keys(SEND_ERRORS) as [SendError, ...SendError[]];

/**
 * An error answer. `valueInr` only with over_cap; `maxSol` only with
 * sol_reserve; `minSol` always with new_wallet_minimum.
 */
export const SendErrorBody = z.object({
  error: z.enum(SEND_ERROR_CODES),
  valueInr: DecimalFigure.optional(),
  maxSol: DecimalFigure.optional(),
  minSol: DecimalFigure.optional(),
});
export type SendErrorBody = z.infer<typeof SendErrorBody>;
