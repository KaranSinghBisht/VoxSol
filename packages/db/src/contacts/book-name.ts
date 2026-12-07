/**
 * The book format's own rule for a contact name, as a change and the
 * book's canonical form carry it: isBookName from @voxsol/solana/message
 * (src/message/fields.ts), copied here so the database layer doesn't
 * depend on the Solana SDK. That rule is FROZEN: books already signed must
 * stay removable forever, so it never tightens without a new message
 * version, and this copy never changes either. test/book-name.test.ts
 * checks the two agree.
 *
 * 1 to 128 UTF-16 code units of well-formed text, no space at either end,
 * no C0 or C1 control, no U+2028 or U+2029, no U+FFFD, no lone surrogate.
 */
const MAX_BOOK_NAME_LENGTH = 128;

function forbiddenUnit(unit: number): boolean {
  return (
    unit <= 0x1f ||
    (unit >= 0x7f && unit <= 0x9f) ||
    unit === 0x2028 ||
    unit === 0x2029 ||
    unit === 0xfffd
  );
}

const isHigh = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

function wellFormedBookText(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (forbiddenUnit(unit) || isLow(unit)) return false;
    if (isHigh(unit)) {
      if (!isLow(value.charCodeAt(index + 1))) return false;
      index += 1;
    }
  }
  return true;
}

export function isBookName(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= MAX_BOOK_NAME_LENGTH &&
    !value.startsWith(' ') &&
    !value.endsWith(' ') &&
    wellFormedBookText(value)
  );
}
