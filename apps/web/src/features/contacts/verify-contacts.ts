import { isSignature, type Address } from '@solana/kit';
import { contactNameProblem } from '@voxsol/intents/contact-name';
import { buildSignedMessage, verifySignedMessage } from '@voxsol/solana/message';
import { signatureBytesOf } from '@/features/signing/wire-fields';
import { contactRecordOf, type StoredContact } from './contract';
import { contactNameKey } from './name-key';

/**
 * A contact as the address book shows it. Usable only once its signature is
 * verified, in this browser, against the session's own wallet; anything
 * else is invalid and can only be removed.
 */
export type ContactView =
  | {
      readonly status: 'usable';
      readonly id: string;
      readonly name: string;
      readonly address: Address;
      readonly signedAt: string;
    }
  | {
      readonly status: 'invalid';
      readonly id: string;
      /** Null when the stored name is not one a contact may have: it isn't shown. */
      readonly name: string | null;
      /** `signature`: it doesn't verify; `duplicate`: another verified contact has the same name. */
      readonly reason: 'signature' | 'duplicate';
    };

async function verifyOne(stored: StoredContact, wallet: Address): Promise<ContactView> {
  const shownName = contactNameProblem(stored.name) === null ? stored.name : null;
  const invalid: ContactView = {
    status: 'invalid',
    id: stored.id,
    name: shownName,
    reason: 'signature',
  };
  const built = buildSignedMessage(contactRecordOf(wallet, stored));
  if (!built.ok || !isSignature(stored.signature)) return invalid;
  const verified = await verifySignedMessage(built.value, signatureBytesOf(stored.signature), {
    kind: 'contact_record',
    wallet,
  });
  if (!verified.ok || verified.value.kind !== 'contact_record') return invalid;
  const { name, address, signedAt } = verified.value;
  return { status: 'usable', id: stored.id, name, address, signedAt };
}

/**
 * Two verified contacts under one name (as contactNameKey compares) can't
 * both be paid by name: speech says the name only. That can only happen if
 * the server kept a record the user replaced, so both are set aside.
 */
function withoutDuplicates(views: readonly ContactView[]): ContactView[] {
  const counts = new Map<string, number>();
  for (const view of views) {
    if (view.status !== 'usable') continue;
    const key = contactNameKey(view.name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return views.map((view) =>
    view.status === 'usable' && (counts.get(contactNameKey(view.name)) ?? 0) > 1
      ? { status: 'invalid', id: view.id, name: view.name, reason: 'duplicate' }
      : view,
  );
}

/**
 * Every stored contact, verified against `wallet`, which must come from the
 * Privy session in this browser, never from the server. The record is
 * rebuilt from the stored fields and this wallet, so a record signed for
 * another wallet, or with any field changed, fails.
 */
export async function verifyContacts(
  stored: readonly StoredContact[],
  wallet: Address,
): Promise<ContactView[]> {
  const views = await Promise.all(stored.map((each) => verifyOne(each, wallet)));
  return withoutDuplicates(views);
}
