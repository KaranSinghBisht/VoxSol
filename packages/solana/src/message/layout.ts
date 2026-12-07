import type { Address } from '@solana/kit';
import {
  isContactNameLine,
  isDocumentVersion,
  isIsoTime,
  isPrivyUserId,
  isWalletAddress,
} from './fields';

/** A contact the user saves: they name an address they pasted or scanned. */
export interface ContactRecord {
  readonly kind: 'contact_record';
  readonly wallet: Address;
  readonly name: string;
  readonly address: Address;
  /** When the user signed it, as Date.prototype.toISOString writes it. */
  readonly signedAt: string;
}

/** What a user confirms before first use: their age, the Terms and the privacy notice. */
export interface FirstUseStatement {
  readonly kind: 'first_use';
  readonly wallet: Address;
  /** Their VoxSol user ID, which is their Privy DID. */
  readonly userId: string;
  readonly termsVersion: string;
  readonly privacyVersion: string;
  readonly signedAt: string;
}

export type SignedMessage = ContactRecord | FirstUseStatement;
export type MessageKind = SignedMessage['kind'];

type Fields<K extends MessageKind> = Omit<Extract<SignedMessage, { kind: K }>, 'kind'>;

/** One line of a message: fixed text, or a label and the value of one field of kind K. */
type Line<K extends MessageKind> =
  | { readonly text: string }
  | {
      readonly label: string;
      readonly field: keyof Fields<K> & string;
      readonly valid: (value: string) => boolean;
    };

/**
 * Every line of each kind, in order. The first line names the kind, so a
 * message of one kind never reads as the other, and the fixed lines say in
 * plain words what signing means. Lines are joined with a line feed and the
 * text ends without one.
 */
const CONTACT_RECORD_LINES: readonly Line<'contact_record'>[] = [
  { text: 'VoxSol contact record' },
  { text: 'I add this contact to my VoxSol address book.' },
  { label: 'Name', field: 'name', valid: isContactNameLine },
  { label: 'Address', field: 'address', valid: isWalletAddress },
  { label: 'Wallet', field: 'wallet', valid: isWalletAddress },
  { label: 'Signed at', field: 'signedAt', valid: isIsoTime },
];

const FIRST_USE_LINES: readonly Line<'first_use'>[] = [
  { text: 'VoxSol first-use statement' },
  { text: 'I confirm that I am 18 years of age or older.' },
  { text: 'I accept the VoxSol Terms of Service and Privacy Notice in the versions below.' },
  { label: 'Terms of Service version', field: 'termsVersion', valid: isDocumentVersion },
  { label: 'Privacy Notice version', field: 'privacyVersion', valid: isDocumentVersion },
  { label: 'VoxSol user ID', field: 'userId', valid: isPrivyUserId },
  { label: 'Wallet', field: 'wallet', valid: isWalletAddress },
  { label: 'Signed at', field: 'signedAt', valid: isIsoTime },
];

/** A line of any kind, its field only a name: what building and reading walk through. */
type AnyLine =
  | { readonly text: string }
  | { readonly label: string; readonly field: string; readonly valid: (value: string) => boolean };

const LAYOUTS: Readonly<Record<MessageKind, readonly AnyLine[]>> = {
  contact_record: CONTACT_RECORD_LINES,
  first_use: FIRST_USE_LINES,
};

const LINE_BREAK = '\n';

/** The message's text, or null if any field breaks its rule. */
export function textOf(message: SignedMessage): string | null {
  const layout = LAYOUTS[message.kind];
  // Read by name from the layout: a caller's extra properties are never written.
  const fields = message as unknown as Readonly<Record<string, unknown>>;
  const lines: string[] = [];
  for (const line of layout) {
    if ('text' in line) {
      lines.push(line.text);
      continue;
    }
    const value = fields[line.field];
    if (typeof value !== 'string' || !line.valid(value)) return null;
    lines.push(`${line.label}: ${value}`);
  }
  return lines.join(LINE_BREAK);
}

/** The fields of `text` laid out as `kind`, or null unless every line is exactly right. */
function readAs(kind: MessageKind, text: string): Record<string, string> | null {
  const layout = LAYOUTS[kind];
  const lines = text.split(LINE_BREAK);
  if (lines.length !== layout.length) return null;
  const fields: Record<string, string> = { kind };
  for (const [index, line] of layout.entries()) {
    const actual = lines[index] ?? '';
    if ('text' in line) {
      if (actual !== line.text) return null;
      continue;
    }
    const prefix = `${line.label}: `;
    if (!actual.startsWith(prefix)) return null;
    const value = actual.slice(prefix.length);
    if (!line.valid(value)) return null;
    fields[line.field] = value;
  }
  return fields;
}

/**
 * The message `text` holds, or null. Strict: the exact lines of one kind, in
 * order, each value valid, nothing before, between or after.
 */
export function messageOf(text: string): SignedMessage | null {
  for (const kind of Object.keys(LAYOUTS) as MessageKind[]) {
    const fields = readAs(kind, text);
    if (fields !== null) return fields as unknown as SignedMessage;
  }
  return null;
}
