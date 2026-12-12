import 'server-only';
import { isAddress, type Address } from '@solana/kit';
import { DbError, upsertUser } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import type { ServerLog } from '@/observability/server-log';
import { getDb, type DbAccess } from '@/server/db';
import { dbErrorLogFields } from '@/server/db-response';

/**
 * The signed-in user's verified wallet, or why there is none. `none` is a
 * user who has not verified a wallet yet. `not_configured` is a missing
 * database. `unavailable` is a database error, logged by its code only.
 */
export type WalletLookup =
  | { readonly ok: true; readonly address: Address }
  | { readonly ok: false; readonly reason: 'none' | 'not_configured' | 'unavailable' };

/**
 * The wallet on the user record for this Privy user, created on first sight
 * the same way /api/me creates it. Never an address from the request: the
 * query string is logged beside the IP, and the record is the one first use
 * verified.
 */
export async function verifiedWallet(
  privyUserId: string,
  env: EnvSource,
  log: ServerLog,
  database: (env: EnvSource) => DbAccess = getDb,
): Promise<WalletLookup> {
  const access = database(env);
  if (!access.ok) {
    log('portfolio.user_unavailable', { reason: access.reason });
    return { ok: false, reason: 'not_configured' };
  }
  try {
    const user = await upsertUser(access.db, privyUserId);
    const address = user.walletAddress;
    if (address !== null && isAddress(address)) return { ok: true, address };
    return { ok: false, reason: 'none' };
  } catch (error) {
    if (!(error instanceof DbError)) throw error;
    log('portfolio.user_unavailable', dbErrorLogFields(error));
    return { ok: false, reason: 'unavailable' };
  }
}
