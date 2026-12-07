import type { Address } from '@solana/kit';
import type { ContactRecord } from '@voxsol/solana/message';
import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { MessageSignature, Signed } from '@/features/signing/sign-steps';
import { base58Of } from '@/features/signing/wire-fields';
import type { AddContactEvent, ContactSaveProblem } from './add-contact-flow';
import type { SaveContactAnswer } from './contacts-api';
import type { AddContactRequest } from './contract';
import type { NewContact } from './new-contact';

export interface AddContactDeps {
  /** useSigner's signMessage: the MFA prompt, the signature, its check. */
  readonly sign: (record: ContactRecord) => Promise<Signed<MessageSignature>>;
  /** POST /api/contacts. */
  readonly save: (request: AddContactRequest) => Promise<ApiOutcome<SaveContactAnswer>>;
  readonly now: () => Date;
  readonly dispatch: (event: AddContactEvent) => void;
}

function saveFailure(outcome: ApiOutcome<SaveContactAnswer>): ContactSaveProblem {
  if (outcome.kind === 'ok') return outcome.value === 'saved' ? 'unavailable' : outcome.value;
  return outcome.kind === 'unavailable' && outcome.rateLimited ? 'slow_down' : 'unavailable';
}

/**
 * Signs the contact record for the session's wallet and saves it. Call it
 * straight from the tap on "Save with your passkey": signing starts before
 * anything is awaited, so the passkey prompt opens inside that tap.
 */
export async function runAddContact(
  deps: AddContactDeps,
  wallet: Address,
  contact: NewContact,
): Promise<void> {
  const record: ContactRecord = {
    kind: 'contact_record',
    wallet,
    name: contact.name,
    address: contact.address,
    signedAt: deps.now().toISOString(),
  };
  const signed = await deps.sign(record);
  if (!signed.ok) {
    deps.dispatch({ type: 'sign_failed', failure: signed.failure });
    return;
  }
  deps.dispatch({ type: 'signed' });
  const outcome = await deps.save({
    name: record.name,
    address: record.address,
    wallet: record.wallet,
    signedAt: record.signedAt,
    signature: base58Of(signed.value.signature),
  });
  if (outcome.kind === 'ok' && outcome.value === 'saved') deps.dispatch({ type: 'saved' });
  else deps.dispatch({ type: 'save_failed', problem: saveFailure(outcome) });
}
