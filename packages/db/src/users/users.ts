import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import {
  CurrencyCode,
  Language,
  parseInput,
  parseRow,
  PrivyUserId,
  SolanaAddress,
  UserId,
} from '../schemas.ts';
import { UserRow, type User } from './user-row.ts';

/** A version label of the Terms or the privacy notice, such as "2026-12-02" or "v1.1". */
const DocumentVersion = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);

const Preferences = z
  .strictObject({ language: Language.optional(), currency: CurrencyCode.optional() })
  .refine((prefs) => prefs.language !== undefined || prefs.currency !== undefined);

export type UserPreferences = z.input<typeof Preferences>;

function theUser(rows: readonly unknown[]): User {
  if (rows[0] === undefined) throw new DbError('user_not_found');
  return parseRow(UserRow, rows[0]);
}

/**
 * The user for a verified Privy user ID, created on first sight, with
 * last_seen_at set to now. Call it with the `sub` of a token the server has
 * verified, never with an ID from the request. Every time on a user is
 * stamped by the database (the users_stamp trigger), never written here:
 * any write to the row counts as a sighting, so a returning user's row is
 * touched with a write that changes no fact.
 */
export async function upsertUser(db: Queryable, privyUserId: string): Promise<User> {
  const id = parseInput(PrivyUserId, privyUserId);
  return guard(async () =>
    theUser(
      await db`
        insert into voxsol.users (privy_user_id) values (${id})
        on conflict (privy_user_id) do update set language = voxsol.users.language
        returning *
      `,
    ),
  );
}

/** The user, or null if there is none with this ID. */
export async function getUser(db: Queryable, userId: string): Promise<User | null> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`select * from voxsol.users where id = ${id}`;
    return rows[0] === undefined ? null : parseRow(UserRow, rows[0]);
  });
}

/**
 * Records the embedded wallet the server verified for this user. Setting
 * the same address again is a no-op; a different one fails with
 * wallet_mismatch, and an address another user holds with wallet_taken.
 */
export async function setUserWallet(
  db: Queryable,
  userId: string,
  walletAddress: string,
): Promise<User> {
  const id = parseInput(UserId, userId);
  const address = parseInput(SolanaAddress, walletAddress);
  return guard(async () => {
    const rows = await db`
      update voxsol.users
      set wallet_address = ${address}
      where id = ${id} and (wallet_address is null or wallet_address = ${address})
      returning *
    `;
    if (rows[0] !== undefined) return parseRow(UserRow, rows[0]);
    const exists = await db`select 1 from voxsol.users where id = ${id}`;
    throw new DbError(exists.length === 0 ? 'user_not_found' : 'wallet_mismatch');
  });
}

/** Sets the language, the currency, or both. A field left out keeps its value. */
export async function setUserPreferences(
  db: Queryable,
  userId: string,
  preferences: UserPreferences,
): Promise<User> {
  const id = parseInput(UserId, userId);
  const prefs = parseInput(Preferences, preferences);
  return guard(async () =>
    theUser(
      await db`
        update voxsol.users
        set language = coalesce(${prefs.language ?? null}, language),
            currency = coalesce(${prefs.currency ?? null}, currency)
        where id = ${id}
        returning *
      `,
    ),
  );
}

/** Records that the user confirmed being 18 or older. The first time counts, and it can't be undone. */
export async function confirmAdult(db: Queryable, userId: string): Promise<User> {
  const id = parseInput(UserId, userId);
  return guard(async () =>
    theUser(
      await db`
        update voxsol.users set adult_confirmed = true
        where id = ${id}
        returning *
      `,
    ),
  );
}

/** Records which version of the Terms the user accepted; the database stamps when, unless it is the version already accepted. */
export async function acceptTerms(db: Queryable, userId: string, version: string): Promise<User> {
  const id = parseInput(UserId, userId);
  const label = parseInput(DocumentVersion, version);
  return guard(async () =>
    theUser(
      await db`
        update voxsol.users set terms_version = ${label}
        where id = ${id}
        returning *
      `,
    ),
  );
}

/** Records which version of the privacy notice the user accepted; the database stamps when, as for the Terms. */
export async function acceptPrivacyNotice(
  db: Queryable,
  userId: string,
  version: string,
): Promise<User> {
  const id = parseInput(UserId, userId);
  const label = parseInput(DocumentVersion, version);
  return guard(async () =>
    theUser(
      await db`
        update voxsol.users set privacy_version = ${label}
        where id = ${id}
        returning *
      `,
    ),
  );
}
