import { isAddress } from '@solana/kit';
import {
  MAX_CONTACT_NAME_LENGTH,
  containsHiddenCharacter,
  contactNameProblem,
} from '@voxsol/intents/contact-name';

/**
 * Checks for the values a signed message carries. Each value fills the rest
 * of one line, so none may hold a line break of any kind: a value that could
 * start a new line could forge one of the fixed lines a reader trusts.
 */

/** Line and paragraph separators, which some viewers show as a new line. contactNameProblem refuses them too; this module keeps its own check. */
const LINE_SEPARATOR = /[\p{Zl}\p{Zp}]/u;

/** An ISO 8601 time in UTC with milliseconds, as Date.prototype.toISOString writes it. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** A Privy user ID (its DID): "did:privy:" and then letters and digits. */
const PRIVY_USER_ID = /^did:privy:[A-Za-z0-9]{1,64}$/;

/** A document version, such as 2026-12-02: letters, digits, dots and dashes. */
const DOCUMENT_VERSION = /^[A-Za-z0-9][A-Za-z0-9.-]{0,31}$/;

/** A Solana address: base58 that decodes to 32 bytes. */
export function isWalletAddress(value: string): boolean {
  return isAddress(value);
}

/**
 * A contact name under the one rule `@voxsol/intents` applies to new names
 * (no control or invisible characters, no address, no long number, one
 * script, already normalized), and with no line or paragraph separator
 * either. What a name must pass to be added.
 */
export function isContactNameLine(value: string): boolean {
  return contactNameProblem(value) === null && !LINE_SEPARATOR.test(value);
}

/**
 * A name as an address book change and the book's canonical form carry it:
 * 1 to 64 characters, already normalized (NFKC, trimmed), with nothing a
 * reader can't see and no line break or tab of any kind, so it fills
 * exactly one line and the signed text shows all of it. Looser than
 * isContactNameLine on purpose: a contact added under an older rule can
 * still be removed, and its book still hashed, after the rule grows
 * stricter. Adding a contact still requires isContactNameLine.
 */
export function isBookName(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= MAX_CONTACT_NAME_LENGTH &&
    value === value.normalize('NFKC').trim() &&
    !containsHiddenCharacter(value) &&
    !LINE_SEPARATOR.test(value)
  );
}

/** A time Date can read back to the same string, so 2026-02-30 is refused. */
export function isIsoTime(value: string): boolean {
  if (!ISO_TIME.test(value)) return false;
  const time = Date.parse(value);
  return !Number.isNaN(time) && new Date(time).toISOString() === value;
}

export function isPrivyUserId(value: string): boolean {
  return PRIVY_USER_ID.test(value);
}

export function isDocumentVersion(value: string): boolean {
  return DOCUMENT_VERSION.test(value);
}

/** What an address book change does to one contact. */
export function isBookAction(value: string): value is 'add' | 'remove' {
  return value === 'add' || value === 'remove';
}

/** A change number as a line writes it: 1 or more, in decimal, no leading zero, below 2^53. */
export function isChangeNumber(value: string): boolean {
  return /^[1-9][0-9]{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
}

/** A SHA-256 digest as 64 lowercase hex digits. */
export function isBookHash(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}
