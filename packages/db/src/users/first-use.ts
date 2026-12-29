import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import {
  Base58Signature,
  Moment,
  parseInput,
  parseRow,
  SolanaAddress,
  UserId,
} from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import type { User } from './user-row.ts';
import { acceptPrivacyNotice, acceptTerms, confirmAdult, setUserWallet } from './users.ts';

/** A version label of the Terms or the privacy notice, as users.ts takes it. */
const DocumentVersion = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);

const FirstUseInput = z.strictObject({
  /** The wallet that signed, now bound to the user (set once). */
  wallet: SolanaAddress,
  termsVersion: DocumentVersion,
  privacyVersion: DocumentVersion,
  /** When the user signed, as the signed statement says. */
  signedAt: Moment,
  /** The wallet's Ed25519 signature over the statement, in base58. */
  signature: Base58Signature,
});

export type FirstUseInput = z.input<typeof FirstUseInput>;

const StatementRow = z
  .object({ id: z.string(), received_at: z.date() })
  .transform((row) => ({ id: row.id, receivedAt: row.received_at }));

export interface RecordedFirstUse {
  /** The user after it: wallet bound, 18+ confirmed, both versions accepted. */
  readonly user: User;
  /** The stored statement's ID and when it arrived, by the database's clock. */
  readonly statement: z.output<typeof StatementRow>;
}

/**
 * Records a first-use statement the route has verified (the signature over
 * the statement, the user, the versions, the identity of the wallet), all
 * or nothing: binds the wallet (set once: another one fails with
 * wallet_mismatch, one another user holds with wallet_taken), records the
 * 18+ confirmation and both acceptances, and stores the statement itself
 * in first_use_statements, whose signature is stored once only
 * (first_use_replayed). This package checks shapes, not the signature.
 */
export async function recordFirstUse(
  db: Queryable,
  userId: string,
  statement: FirstUseInput,
): Promise<RecordedFirstUse> {
  const id = parseInput(UserId, userId);
  const input = parseInput(FirstUseInput, statement);
  return guard(() =>
    inTransaction(db, async (tx) => {
      await setUserWallet(tx, id, input.wallet);
      await confirmAdult(tx, id);
      await acceptTerms(tx, id, input.termsVersion);
      const user = await acceptPrivacyNotice(tx, id, input.privacyVersion);
      const rows = await tx`
        insert into voxsol.first_use_statements (
          user_id, wallet_address, terms_version, privacy_version, signed_at, signature
        ) values (
          ${id}, ${input.wallet}, ${input.termsVersion}, ${input.privacyVersion},
          ${input.signedAt}, ${input.signature}
        )
        returning id, received_at
      `;
      return { user, statement: parseRow(StatementRow, rows[0]) };
    }),
  );
}
