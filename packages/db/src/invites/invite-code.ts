import { createHash, randomBytes } from 'node:crypto';

/** Crockford's base32: no I, L, O or U, so a code read aloud or retyped survives. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 20;
const GROUP = 5;
/** 20 characters of ALPHABET, nothing else. */
const NORMALIZED_CODE = /^[0-9A-HJKMNP-TV-Z]{20}$/;

/**
 * A new invite code: 20 characters from 32, so 100 random bits, shown in
 * groups of five ("7K3QF-9XW2M-..."). Each byte picks one character; 256 is
 * a multiple of 32, so every character is equally likely.
 */
export function newInviteCode(): string {
  const characters = [...randomBytes(CODE_LENGTH)].map((byte) => ALPHABET.charAt(byte % 32));
  const groups: string[] = [];
  for (let start = 0; start < CODE_LENGTH; start += GROUP) {
    groups.push(characters.slice(start, start + GROUP).join(''));
  }
  return groups.join('-');
}

/**
 * The code as typed, in the one form that is hashed: upper case, without
 * spaces or dashes, with the letters Crockford reads as digits (O as 0,
 * I and L as 1) turned into those digits. Null if it can't be a code.
 */
export function normalizeInviteCode(typed: string): string | null {
  if (typed.length > 64) return null;
  const code = typed.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return NORMALIZED_CODE.test(code) ? code : null;
}

/** What the database stores for a code: SHA-256 of a labelled, normalized form. */
export function hashInviteCode(normalized: string): Buffer {
  return createHash('sha256').update(`voxsol-invite-v1:${normalized}`, 'utf8').digest();
}
