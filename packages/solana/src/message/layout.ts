import type { Address } from '@solana/kit';
import {
  isBookAction,
  isBookHash,
  isBookName,
  isChangeNumber,
  isDocumentVersion,
  isIsoTime,
  isPrivyUserId,
  isWalletAddress,
} from './fields';

/**
 * One change to the user's address book, signed with the state of the
 * whole book after it: adding or removing one contact, numbered from 1, so
 * a server can't serve an older book, a removed contact, or a contact the
 * user never added (see book.ts).
 */
export interface AddressBookChange {
  readonly kind: 'address_book_change';
  readonly wallet: Address;
  readonly action: 'add' | 'remove';
  readonly name: string;
  readonly address: Address;
  /** 1 for the book's first change, then the previous change's number plus 1. */
  readonly change: number;
  /** addressBookHash of the book as it stands after this change: 64 lowercase hex digits. */
  readonly bookAfter: string;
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

export type SignedMessage = AddressBookChange | FirstUseStatement;
export type MessageKind = SignedMessage['kind'];

type Fields<K extends MessageKind> = Omit<Extract<SignedMessage, { kind: K }>, 'kind'>;

/**
 * One line of a message: fixed text, or a label and the value of one field
 * of kind K. A `count` field is a whole number, written in decimal.
 */
type Line<K extends MessageKind> =
  | { readonly text: string }
  | {
      readonly label: string;
      readonly field: keyof Fields<K> & string;
      readonly valid: (value: string) => boolean;
      readonly count?: true;
    };

/**
 * Every line of each kind, in order. The first line names the kind, so a
 * message of one kind never reads as the other, and the fixed lines say in
 * plain words what signing means. Lines are joined with a line feed and the
 * text ends without one.
 */
const ADDRESS_BOOK_CHANGE_LINES: readonly Line<'address_book_change'>[] = [
  { text: 'VoxSol address book change' },
  { text: 'I make this change to my VoxSol address book.' },
  { label: 'Action', field: 'action', valid: isBookAction },
  { label: 'Name', field: 'name', valid: isBookName },
  { label: 'Address', field: 'address', valid: isWalletAddress },
  { label: 'Change number', field: 'change', valid: isChangeNumber, count: true },
  { label: 'Address book after this change', field: 'bookAfter', valid: isBookHash },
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
  | {
      readonly label: string;
      readonly field: string;
      readonly valid: (value: string) => boolean;
      readonly count?: true;
    };

const LAYOUTS: Readonly<Record<MessageKind, readonly AnyLine[]>> = {
  address_book_change: ADDRESS_BOOK_CHANGE_LINES,
  first_use: FIRST_USE_LINES,
};

const LINE_BREAK = '\n';

/** The layout of `kind`, or undefined for a kind that doesn't exist (a caller's mistake). */
function layoutOf(kind: string): readonly AnyLine[] | undefined {
  return Object.hasOwn(LAYOUTS, kind) ? LAYOUTS[kind as MessageKind] : undefined;
}

/** A field's value as its line writes it, or null if it has the wrong type. */
function written(value: unknown, count: boolean): string | null {
  if (count) return typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : null;
  return typeof value === 'string' ? value : null;
}

/** The message's text, or null if its kind is unknown or any field breaks its rule. */
export function textOf(message: SignedMessage): string | null {
  const layout = layoutOf(message.kind);
  if (layout === undefined) return null;
  // Read by name from the layout: a caller's extra properties are never written.
  const fields = message as unknown as Readonly<Record<string, unknown>>;
  const lines: string[] = [];
  for (const line of layout) {
    if ('text' in line) {
      lines.push(line.text);
      continue;
    }
    const value = written(fields[line.field], line.count === true);
    if (value === null || !line.valid(value)) return null;
    lines.push(`${line.label}: ${value}`);
  }
  return lines.join(LINE_BREAK);
}

/** The fields of `text` laid out as `kind`, or null unless every line is exactly right. */
function readAs(kind: MessageKind, text: string): Record<string, string | number> | null {
  const layout = LAYOUTS[kind];
  const lines = text.split(LINE_BREAK);
  if (lines.length !== layout.length) return null;
  const fields: Record<string, string | number> = { kind };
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
    fields[line.field] = line.count === true ? Number(value) : value;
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
