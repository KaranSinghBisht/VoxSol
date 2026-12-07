import { z } from 'zod';
import type { Queryable } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import {
  CurrencyCode,
  Language,
  Moment,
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
 * last_seen_at moved forward. Call it with the `sub` of a token the server
 * has verified, never with an ID from the request.
 */
export async function upsertUser(db: Queryable, privyUserId: string, now: Date): Promise<User> {
  const id = parseInput(PrivyUserId, privyUserId);
  const at = parseInput(Moment, now);
  return guard(async () =>
    theUser(
      await db`
        insert into voxsol.users (privy_user_id, created_at, last_seen_at)
        values (${id}, ${at}, ${at})
        on conflict (privy_user_id) do update
          set last_seen_at = greatest(voxsol.users.last_seen_at, excluded.last_seen_at)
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
  now: Date,
): Promise<User> {
  const id = parseInput(UserId, userId);
  const address = parseInput(SolanaAddress, walletAddress);
  const at = parseInput(Moment, now);
  return guard(async () => {
    const rows = await db`
      update voxsol.users
      set wallet_address = ${address}, wallet_verified_at = coalesce(wallet_verified_at, ${at})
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

/** Records that the user confirmed being 18 or older. The first time counts; later calls keep it. */
export async function confirmAdult(db: Queryable, userId: string, now: Date): Promise<User> {
  const id = parseInput(UserId, userId);
  const at = parseInput(Moment, now);
  return guard(async () =>
    theUser(
      await db`
        update voxsol.users set adult_confirmed_at = coalesce(adult_confirmed_at, ${at})
        where id = ${id}
        returning *
      `,
    ),
  );
}

/** Records which version of the Terms the user accepted, and when. */
export async function acceptTerms(
  db: Queryable,
  userId: string,
  version: string,
  now: Date,
): Promise<User> {
  const id = parseInput(UserId, userId);
  const label = parseInput(DocumentVersion, version);
  const at = parseInput(Moment, now);
  return guard(async () =>
    theUser(
      await db`
        update voxsol.users set terms_version = ${label}, terms_accepted_at = ${at}
        where id = ${id}
        returning *
      `,
    ),
  );
}

/** Records which version of the privacy notice the user accepted, and when. */
export async function acceptPrivacyNotice(
  db: Queryable,
  userId: string,
  version: string,
  now: Date,
): Promise<User> {
  const id = parseInput(UserId, userId);
  const label = parseInput(DocumentVersion, version);
  const at = parseInput(Moment, now);
  return guard(async () =>
    theUser(
      await db`
        update voxsol.users set privacy_version = ${label}, privacy_accepted_at = ${at}
        where id = ${id}
        returning *
      `,
    ),
  );
}
