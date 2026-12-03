/**
 * Address checks without dependencies, so `@voxsol/intents/address` can be
 * used without zod. Solana addresses are 32 bytes written in base58: 32 to
 * 44 characters from an alphabet without 0, O, I and l.
 */
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/**
 * A run of 32 or more base58 characters. Every address is at least 32 of
 * them, and any longer run (a signature, a secret key) contains one.
 * This is the only copy of the pattern: spoken-preview imports it from here.
 */
const BASE58_RUN = /[1-9A-HJ-NP-Za-km-z]{32,}/;
const BASE58_RUNS = /[1-9A-HJ-NP-Za-km-z]{32,}/g;

/**
 * Base58, then a stretch of spaces and dot-like marks, then base58 again:
 * the shape of an abbreviated address. The stretch is captured, to count
 * its dots.
 */
const BASE58_AROUND_DOTS = /[1-9A-HJ-NP-Za-km-z]([\s.·•∙⋅・⋮⋯⋰⋱]+)(?=[1-9A-HJ-NP-Za-km-z])/gu;
/** One dot of an ellipsis: a full stop, or a middle dot, bullet or dot operator standing in for one. */
const DOT_LIKE = /[.·•∙⋅・]/gu;
/** A whole ellipsis in one character: midline, vertical or diagonal. NFKC already spells "…" as "...". */
const ELLIPSIS_LIKE = /[⋮⋯⋰⋱]/u;

/** Everything that is not a letter or a digit in some script: spaces, punctuation, symbols, combining and invisible marks. */
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]/gu;

/**
 * A run of 20 or more characters a reader could take for part of an address:
 * digits, Latin letters, and letters of the scripts that have Latin
 * lookalikes. Counting all of them, not only base58, means that swapping in
 * an "l", "0", "O" or "I" (which base58 leaves out) or a Cyrillic "х" can't
 * break a fragment into pieces too short to notice.
 */
const ADDRESS_LOOKING_RUNS =
  /[0-9\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Coptic}\p{Script=Lisu}]{20,}/gu;
const ASCII_DIGIT = /[0-9]/;

const ADDRESS_BYTES = 32;
const MIN_ADDRESS_LENGTH = 32;
const MAX_ADDRESS_LENGTH = 44;

/**
 * True if `text`, after NFKC normalization, holds a run of 32 or more base58
 * characters. Strict on purpose, for output that must never show an
 * address: it also flags runs that would not decode to one.
 */
export function containsAddressLike(text: string): boolean {
  return BASE58_RUN.test(text.normalize('NFKC'));
}

/**
 * True if `text`, after NFKC normalization, holds an abbreviated address:
 * base58 on both sides of something that reads as an ellipsis, as in
 * "7xKX...gAsU", "7xKX…gAsU", "7xKX ... gAsU", "7xKX···gAsU" or "7xKX⋯gAsU".
 * Two dot-like marks make an ellipsis, with or without spaces around them;
 * one does not, so "Prof. Sharma" and "Neha.S" pass. A contact name may hold
 * none, and the spoken-preview guard allows only the exact short addresses of
 * verified recipients.
 */
export function containsAbbreviatedAddress(text: string): boolean {
  for (const match of text.normalize('NFKC').matchAll(BASE58_AROUND_DOTS)) {
    if (readsAsEllipsis(match[1] ?? '')) return true;
  }
  return false;
}

function readsAsEllipsis(separators: string): boolean {
  return ELLIPSIS_LIKE.test(separators) || (separators.match(DOT_LIKE)?.length ?? 0) >= 2;
}

/**
 * True if `text` holds something a reader could take for part of an address:
 * once every separator is removed (as in containsHiddenAddress), a run of 20
 * or more address-looking characters with at least one digit. A fragment of
 * a real address almost always has a digit (about 99.5% of 32-character
 * ones), and a real name of 20 letters almost never does, so
 * "AnantharamanVenkataramanKrishnan" passes. Without this, a contact could be
 * saved under the first 42 characters of the address its victim expects to
 * pay, and the confirmation would show that familiar start.
 */
export function containsAddressFragment(text: string): boolean {
  const lettersAndDigits = text.normalize('NFKC').replace(NOT_LETTER_OR_DIGIT, '');
  for (const [run] of lettersAndDigits.matchAll(ADDRESS_LOOKING_RUNS)) {
    if (ASCII_DIGIT.test(run)) return true;
  }
  return false;
}

/**
 * Decodes base58, or returns null if `text` has a character outside the
 * alphabet. Each leading "1" is a zero byte. Meant for short strings such as
 * addresses.
 */
export function decodeBase58(text: string): Uint8Array | null {
  let value = 0n;
  for (const char of text) {
    const digit = BASE58_ALPHABET.indexOf(char);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  for (; value > 0n; value >>= 8n) bytes.push(Number(value & 0xffn));
  const leadingZeros = text.length - text.replace(/^1+/, '').length;
  return Uint8Array.from([...Array<number>(leadingZeros).fill(0), ...bytes.reverse()]);
}

/** True if `text` is a Solana address: 32 to 44 base58 characters that decode to exactly 32 bytes. */
export function isSolanaAddress(text: string): boolean {
  if (text.length < MIN_ADDRESS_LENGTH || text.length > MAX_ADDRESS_LENGTH) return false;
  return decodeBase58(text)?.length === ADDRESS_BYTES;
}

/** Whether `leadingOnes` zero bytes followed by `value`, big-endian, make exactly 32 bytes. */
function decodesTo32Bytes(value: bigint, leadingOnes: number): boolean {
  const valueBytes = ADDRESS_BYTES - leadingOnes;
  if (valueBytes <= 0) return valueBytes === 0 && value === 0n;
  return value >= 1n << BigInt(8 * (valueBytes - 1)) && value < 1n << BigInt(8 * valueBytes);
}

/**
 * True if some prefix of `chars`, 32 to 44 characters long, decodes to
 * exactly 32 bytes. `chars` holds only base58 characters. There is no digit
 * requirement: a 32-byte value without leading zero bytes is always 43 or 44
 * characters, and any shorter address starts with '1', so exempting runs
 * without a digit would only ever let complete digit-free addresses through.
 */
function startsWithAddress(chars: string): boolean {
  let value = 0n;
  let leadingOnes = 0;
  for (let length = 1; length <= chars.length; length += 1) {
    const char = chars.charAt(length - 1);
    value = value * 58n + BigInt(BASE58_ALPHABET.indexOf(char));
    if (char === '1' && value === 0n) leadingOnes += 1;
    if (length >= MIN_ADDRESS_LENGTH && decodesTo32Bytes(value, leadingOnes)) return true;
  }
  return false;
}

/** Tries every start in the run, so letters glued to either end can't hide an address. */
function runHoldsAddress(run: string): boolean {
  for (let start = 0; start + MIN_ADDRESS_LENGTH <= run.length; start += 1) {
    if (startsWithAddress(run.slice(start, start + MAX_ADDRESS_LENGTH))) return true;
  }
  return false;
}

/**
 * True if `text` hides a Solana address. After NFKC normalization, every
 * character that is not a letter or a digit is removed, so no separator
 * (spaces, dots, underscores, slashes, commas, invisible marks) can split an
 * address up. A stretch of base58 then counts only if it decodes to exactly
 * 32 bytes, so long real names such as "Papa ji Ravi Kumar Sharma Pune Chacha
 * Tau" pass. Only a run of 43 or more base58 characters (or a shorter one
 * starting with 1) can decode to 32 bytes, so a real name is flagged only if it
 * is that long without a single 0, O, I or l; the error asks for a shorter one.
 */
export function containsHiddenAddress(text: string): boolean {
  const lettersAndDigits = text.normalize('NFKC').replace(NOT_LETTER_OR_DIGIT, '');
  for (const [run] of lettersAndDigits.matchAll(BASE58_RUNS)) {
    if (runHoldsAddress(run)) return true;
  }
  return false;
}
