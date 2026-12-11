import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, UserId } from '../schemas.ts';

/**
 * Erases every row of one user, audit chain and transcript key included,
 * through voxsol.erase_user (migrations/0017_account_deletion.sql). Owner only:
 * call it from an operator's script with the owner's connection; the app's
 * role gets permission_denied. Every other user's chain stays whole.
 */
export async function eraseUser(db: Queryable, userId: string): Promise<void> {
  const id = parseInput(UserId, userId);
  await guard(async () => {
    await db`select voxsol.erase_user(${id})`;
  });
}
