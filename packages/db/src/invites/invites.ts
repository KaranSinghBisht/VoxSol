import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import { Moment, parseInput, parseRow, StorableText, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { hashInviteCode, newInviteCode, normalizeInviteCode } from './invite-code.ts';

const NewInvite = z.strictObject({
  /** Who it is for, in a word or two. Not an email address or a phone number. */
  note: StorableText.min(1).max(100),
  maxUses: z.int().min(1).max(1000),
  /** When the code stops working. The database refuses one already in the past by its clock. */
  expiresAt: Moment,
});

export type NewInvite = z.input<typeof NewInvite>;

export interface CreatedInvite {
  readonly inviteId: string;
  /** The code to hand out. Shown once: only its hash is stored. */
  readonly code: string;
}

/** The invite as the database judges it now, by its own clock. */
const InviteRow = z.object({
  id: UserId,
  expired: z.boolean(),
  used_up: z.boolean(),
});

/**
 * A new invite code. Not tied to any user, and not something a user's
 * request should ever trigger: call it from an operator's script.
 */
export async function createInvite(db: Queryable, invite: NewInvite): Promise<CreatedInvite> {
  const input = parseInput(NewInvite, invite);
  const code = newInviteCode();
  const hash = hashInviteCode(normalizeInviteCode(code) ?? '');
  return guard(async () => {
    const rows = await db`
      insert into voxsol.invites (code_hash, note, max_uses, expires_at)
      values (${hash}, ${input.note}, ${input.maxUses}, ${input.expiresAt})
      returning id
    `;
    return { inviteId: parseRow(z.object({ id: UserId }), rows[0]).id, code };
  });
}

/**
 * Redeems a code for this user: invite_not_found for a code that doesn't
 * exist (or isn't shaped like one), invite_expired (by the database's
 * clock), invite_used_up, and invite_already_redeemed when this user has
 * redeemed a code before.
 */
export async function redeemInvite(
  db: Queryable,
  userId: string,
  typedCode: string,
): Promise<{ readonly inviteId: string }> {
  const id = parseInput(UserId, userId);
  const normalized = normalizeInviteCode(parseInput(z.string(), typedCode));
  if (normalized === null) throw new DbError('invite_not_found');
  const hash = hashInviteCode(normalized);
  return guard(() =>
    inTransaction(db, async (tx) => {
      // FOR UPDATE: two people redeeming the last use can't both get it.
      const rows = await tx`
        select id, expires_at <= voxsol.clock() as expired, use_count >= max_uses as used_up
        from voxsol.invites
        where code_hash = ${hash}
        for update
      `;
      if (rows[0] === undefined) throw new DbError('invite_not_found');
      const invite = parseRow(InviteRow, rows[0]);
      if (invite.expired) throw new DbError('invite_expired');
      if (invite.used_up) throw new DbError('invite_used_up');
      await tx`
        insert into voxsol.invite_redemptions (invite_id, user_id) values (${invite.id}, ${id})
      `;
      await tx`update voxsol.invites set use_count = use_count + 1 where id = ${invite.id}`;
      return { inviteId: invite.id };
    }),
  );
}

/** Whether this user has redeemed an invite code. */
export async function hasRedeemedInvite(db: Queryable, userId: string): Promise<boolean> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`select 1 from voxsol.invite_redemptions where user_id = ${id}`;
    return rows.length > 0;
  });
}
