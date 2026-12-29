import * as z from 'zod';
import { CurrencyCode, Language, PrivyUserId, UserId } from '../schemas.ts';

const nullableDate = z.date().nullable();

/** A users row as postgres.js returns it, mapped to the shape callers see. */
export const UserRow = z
  .object({
    id: UserId,
    privy_user_id: PrivyUserId,
    wallet_address: z.string().nullable(),
    wallet_verified_at: nullableDate,
    language: Language.nullable(),
    currency: CurrencyCode.nullable(),
    adult_confirmed_at: nullableDate,
    terms_version: z.string().nullable(),
    terms_accepted_at: nullableDate,
    privacy_version: z.string().nullable(),
    privacy_accepted_at: nullableDate,
    created_at: z.date(),
    last_seen_at: z.date(),
    deletion_requested_at: nullableDate,
  })
  .transform((row) => ({
    id: row.id,
    privyUserId: row.privy_user_id,
    /** The embedded wallet the server verified for this user; null until then. */
    walletAddress: row.wallet_address,
    walletVerifiedAt: row.wallet_verified_at,
    /** Null until the user picks one. */
    language: row.language,
    currency: row.currency,
    adultConfirmedAt: row.adult_confirmed_at,
    termsVersion: row.terms_version,
    termsAcceptedAt: row.terms_accepted_at,
    privacyVersion: row.privacy_version,
    privacyAcceptedAt: row.privacy_accepted_at,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    /** When the user asked to delete the account. Null until then, and after they keep it. */
    deletionRequestedAt: row.deletion_requested_at,
  }));

export type User = z.output<typeof UserRow>;
