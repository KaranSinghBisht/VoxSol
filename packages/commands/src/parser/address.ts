import {
  containsAbbreviatedAddress,
  containsAddressFragment,
  containsAddressLike,
  containsHiddenAddress,
} from '@voxsol/intents/address';

/** A word that could be a chunk of an address read aloud: base58 only, short. */
const CHUNK = /^[1-9A-HJ-NP-Za-km-z]{1,12}$/;
/** Leading and trailing punctuation around a word ("gAsU," or "(7xKX"). */
const EDGES = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
/** An address is at least 32 base58 characters. */
const MIN_ADDRESS_LENGTH = 32;

/** Spaces and dot-like marks, the stuff between the halves of a shortened address. */
const SEPARATORS = /([\s.·•∙⋅・⋮⋯⋰⋱]+)/u;
/** 3 to 8 base58 characters: one half of "7xKX...gAsU". */
const HALF = /^[1-9A-HJ-NP-Za-km-z]{3,8}$/;

/**
 * True for a half that looks like a piece of an address rather than a word:
 * a digit, or capitals inside it ("7xKX", "gAsU", "9QzM"). "Rahul", "ko"
 * and "Mummy" do not, so "Rahul ko... 500 rupaye" is a pause.
 */
const looksLikeAddressHalf = (half: string): boolean =>
  HALF.test(half) && (/\d/.test(half) || /[a-z][A-Z]|[A-Z]{2}.*[a-z]|[a-z].*[A-Z]{2}/.test(half));

/**
 * True if two neighbouring words read as a shortened address, by the check
 * `@voxsol/intents` exports, and at least one of them looks like a piece of
 * an address. Chat puts "..." between ordinary words all the time.
 */
function holdsShortenedAddress(text: string): boolean {
  // Split keeps the separators at odd places; only the words have punctuation to trim.
  const parts = text
    .split(SEPARATORS)
    .map((part, index) => (index % 2 === 0 ? part.replace(EDGES, '') : part));
  for (let i = 0; i + 2 < parts.length; i += 2) {
    const [left = '', separator = '', right = ''] = parts.slice(i, i + 3);
    const either = looksLikeAddressHalf(left) || looksLikeAddressHalf(right);
    if (either && containsAbbreviatedAddress(`${left}${separator}${right}`)) return true;
  }
  return false;
}

/** Whole words, punctuation trimmed. */
const wordsOf = (text: string): string[] =>
  text
    .split(/\s+/u)
    .map((word) => word.replace(EDGES, ''))
    .filter((word) => word !== '');

/**
 * A word that may be one chunk of an address read aloud: short base58, and
 * not a word the parser knows, unless it is only digits or one or two
 * characters ("97", "k", "do"), which an address's chunks often are. Known
 * longer words ("bhejo", "USDC") end a run, so an ordinary sentence never
 * adds up to the 43 or so characters an address needs.
 */
function isChunk(word: string, isKnown: (word: string) => boolean): boolean {
  if (!CHUNK.test(word)) return false;
  return !isKnown(word) || word.length <= 2 || /^\d+$/.test(word);
}

/**
 * True if consecutive chunks join into an address: one read out in pieces
 * ("7xKX tg2C W87d ..."), as speech-to-text writes it.
 */
function holdsChunkedAddress(
  words: readonly string[],
  isKnown: (word: string) => boolean,
): boolean {
  let run = '';
  for (const word of [...words, '']) {
    if (word !== '' && isChunk(word, isKnown)) {
      run += word;
      continue;
    }
    if (run.length >= MIN_ADDRESS_LENGTH && containsHiddenAddress(run)) return true;
    run = '';
  }
  return false;
}

/**
 * True if `text` holds anything shaped like a Solana address, with the
 * checks `@voxsol/intents` exports: a run of 32 or more base58 characters
 * anywhere, an abbreviated address ("7xKX...gAsU"), a word that hides a
 * whole address behind separators or holds a long piece of one, or an
 * address read out in chunks. A command never sends to an address, so any
 * of these refuses it.
 */
export function mentionsAddress(text: string, isKnown: (word: string) => boolean): boolean {
  const normalized = text.normalize('NFKC');
  if (containsAddressLike(normalized) || holdsShortenedAddress(normalized)) return true;
  const words = wordsOf(normalized);
  if (words.some((word) => containsHiddenAddress(word) || containsAddressFragment(word))) {
    return true;
  }
  return holdsChunkedAddress(words, isKnown);
}
