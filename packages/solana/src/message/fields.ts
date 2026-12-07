import { isAddress } from '@solana/kit';
import { contactNameProblem } from '@voxsol/intents/contact-name';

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
 * A contact name under the one rule `@voxsol/intents` applies everywhere
 * (no control or invisible characters, no address, no long number, already
 * normalized), and with no line or paragraph separator either.
 */
export function isContactNameLine(value: string): boolean {
  return contactNameProblem(value) === null && !LINE_SEPARATOR.test(value);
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
