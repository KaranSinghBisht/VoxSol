import { isAddress, isSignature } from '@solana/kit';
import { TOKEN_SYMBOLS } from '@voxsol/intents/tokens';
import { z } from 'zod';
import { KIT_ERRORS } from '@/features/auth/api-errors';

/**
 * GET /api/activity: the signed-in user's own wallet only, newest first, a
 * page at a time. Shared by the browser and the server: no server-only
 * import here.
 */

/** The longest cursor the route takes: it names at most four positions. */
export const MAX_CURSOR_LENGTH = 1024;

/** The query string: only an optional cursor. Any other name (an address, say) is refused. */
export const ActivityQuery = z.strictObject({
  cursor: z
    .string()
    .min(1)
    .max(MAX_CURSOR_LENGTH)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});
export type ActivityQuery = z.infer<typeof ActivityQuery>;

/**
 * The kit's codes, and `cursor_expired`: a cursor this server instance did
 * not hand this user in the last half hour (server/issued-cursors.ts). The
 * list starts again from the top.
 */
export const ACTIVITY_ERRORS = { ...KIT_ERRORS, cursor_expired: 410 } as const;
export type ActivityError = keyof typeof ACTIVITY_ERRORS;

/**
 * What an entry is:
 * - send, swap: from VoxSol's ledger;
 * - receive: read from the chain (or a receive the ledger holds);
 * - outside: something left the wallet in a transaction VoxSol didn't make
 *   (signed elsewhere, or moved by a delegate), read from the chain;
 * - between_wallets: a move between the user's main wallet and their
 *   allowance wallet, never counted as a sale (between-wallets.ts).
 */
export const ENTRY_KINDS = ['send', 'swap', 'receive', 'outside', 'between_wallets'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export const ENTRY_STATUSES = ['submitted', 'finalized', 'failed'] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

/**
 * How a failed entry failed: `landed` (it landed and failed on chain, and
 * its network fee was paid) or `never_landed` (nothing left the wallet).
 */
export const FAILURE_KINDS = ['landed', 'never_landed'] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

const BaseUnitsText = z.string().regex(/^(0|[1-9][0-9]{0,19})$/);
const DecimalText = z.string().regex(/^(0|[1-9][0-9]{0,24})(\.[0-9]{1,18})?$/);
const AddressText = z.string().refine((value): boolean => isAddress(value));
const SignatureText = z.string().refine((value): boolean => isSignature(value));

/** One token movement of an entry: an exact amount in base units, and its value then, if stored. */
export const ActivityLeg = z.strictObject({
  direction: z.enum(['in', 'out']),
  token: z.enum(TOKEN_SYMBOLS),
  amount: BaseUnitsText,
  /** The value in the entry's `currency` when it was recorded; null when none was stored. */
  valueThen: DecimalText.nullable(),
});
export type ActivityLeg = z.infer<typeof ActivityLeg>;

export const ActivityEntry = z.strictObject({
  /** `ledger`: VoxSol's own record of a send or swap; `chain`: read from the chain by the server. */
  source: z.enum(['ledger', 'chain']),
  signature: SignatureText,
  kind: z.enum(ENTRY_KINDS),
  status: z.enum(ENTRY_STATUSES),
  failure: z.enum(FAILURE_KINDS).nullable(),
  /** ISO 8601: when the ledger recorded it, or the block's time on chain; null when the node has none. */
  at: z.iso.datetime({ offset: false }).nullable(),
  legs: z.array(ActivityLeg).max(8),
  /** The currency `valueThen` is in, or null when no value was stored. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  /** The network fee the user paid, in lamports; null where the user paid none (a receive). */
  feeLamports: BaseUnitsText.nullable(),
  /**
   * The other side's address: the recipient of a send, the sender of a
   * receive, or null (a swap, or a sender the transaction doesn't show).
   * The browser names it only from the user's own verified address book.
   */
  counterparty: AddressText.nullable(),
});
export type ActivityEntry = z.infer<typeof ActivityEntry>;

/**
 * Whether the chain was read for this page:
 * - ok: receives are listed with the ledger's entries;
 * - unavailable: the chain didn't answer in time, so this listing shows
 *   VoxSol's own entries only, to its end;
 * - incomplete: a read failed partway; "More" tries again from there;
 * - cut: more transactions in one block than one page can read; older
 *   receives can't be listed here.
 */
export const CHAIN_STATES = ['ok', 'unavailable', 'incomplete', 'cut'] as const;
export type ChainState = (typeof CHAIN_STATES)[number];

export const ActivityResponse = z.strictObject({
  entries: z.array(ActivityEntry).max(100),
  /** Pass back as `cursor` for the next page; null at the end. */
  cursor: z.string().max(MAX_CURSOR_LENGTH).nullable(),
  chain: z.enum(CHAIN_STATES),
  /** Transactions on this page that moved only tokens outside the beta's, not listed. */
  otherTokensSkipped: z.int().nonnegative(),
  /** Transactions on this page the server couldn't read, not listed: the explorer has them. */
  unreadableSkipped: z.int().nonnegative(),
});
export type ActivityResponse = z.infer<typeof ActivityResponse>;
