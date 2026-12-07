type Rule = readonly [RegExp, string];

// Every pattern below runs in linear time: each either starts at a word
// boundary or behind a lookbehind that refuses a start inside a run, so a
// long string of one character can't make it backtrack from every position.

/** A JWT, such as Privy's access token. */
const JWT: Rule = [/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g, '[token]'];
const BEARER: Rule = [/\bBearer\s+[^\s"',;]+/gi, 'Bearer [token]'];
/** A Privy user ID, such as did:privy:cmx5lad1k011p0gl5c9nqdy0i. */
const PRIVY_USER: Rule = [/\bdid:privy:[\w-]+/gi, '[user]'];
/**
 * An email address: a local part, "@" and dot-separated labels, the last
 * with a letter in it, so a package path such as react@19.3.1 stays. It
 * ends where no further label follows, so a sentence's full stop after it
 * doesn't save it, nor does a hyphenated last label (a@b.app-x).
 */
const EMAIL: Rule = [
  /(?<![\w.+%-])[\w.+%-]+@(?:[a-z0-9-]+\.)+(?=[a-z0-9-]*[a-z])[a-z0-9-]+(?![\w@-]|\.[a-z0-9])/gi,
  '[email]',
];
/** A UUID, the shape of a Helius key. */
const UUID: Rule = [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[key]'];
/** 32 or more hex digits: keys, hashes, Ethereum addresses. */
const HEX: Rule = [/\b(?:0x)?[0-9a-f]{32,}\b/gi, '[key]'];
/** 32 to 44 base58 characters: the shape of a Solana address. */
const ADDRESS: Rule = [/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g, '[address]'];
/** Anything else as long: base64 and base64url tokens, longer base58 (keys, signatures). */
const LONG_TOKEN: Rule = [/(?<![\w+-])[\w+-]{32,}={0,2}/g, '[key]'];

/**
 * What error reports must never carry. Order matters: the specific shapes
 * go first, so they keep their label, and the catch-all for long tokens last.
 */
const RULES: readonly Rule[] = [JWT, BEARER, PRIVY_USER, EMAIL, UUID, HEX, ADDRESS, LONG_TOKEN];

/**
 * The rules for a stack frame's file, module and function names. The
 * catch-all would turn a long function or chunk name into [key] and merge
 * unrelated issues, and no key or token belongs in a frame's name anyway.
 */
const FRAME_RULES: readonly Rule[] = [JWT, EMAIL, ADDRESS];

/** Longer strings are cut first: no event field needs more, and it bounds the work. */
const MAX_LENGTH = 4_096;

/**
 * A word (a run without spaces or quotes) with the query and fragment of a
 * URL in it removed: from the first "?" or "#" after its "http(s)://" or
 * first "/". A query can carry a wallet address or a token in any shape.
 */
function stripQuery(word: string): string {
  const start = word.search(/https?:\/\/|\//);
  if (start === -1) return word;
  const cut = word.slice(start).search(/[?#]/);
  return cut === -1 ? word : word.slice(0, start + cut);
}

/**
 * A character no token, key, address or email can contain: whitespace, and
 * punctuation the rules never take in (".", "/", "@", ":", "+", "=", "%" and
 * "-" all can be inside one).
 */
const DELIMITER = /[\s"'`<>,;(){}[\]|]/;

/**
 * The text cut to MAX_LENGTH, never inside a token: a cut there would leave
 * too little of it (an address's first 20 characters, half an email) for
 * the rules to recognise. So the cut goes back to just after the last
 * delimiter, and text with none before the cut is dropped whole.
 */
function cut(text: string): string {
  if (text.length <= MAX_LENGTH) return text;
  let end = MAX_LENGTH;
  if (!DELIMITER.test(text.charAt(end))) {
    while (end > 0 && !DELIMITER.test(text.charAt(end - 1))) end -= 1;
  }
  return `${text.slice(0, end)}...`;
}

function prepare(text: string): string {
  // An encoded "@" is still an email address.
  return cut(text)
    .replace(/%40/gi, '@')
    .replace(/[^\s"'<>]+/g, stripQuery);
}

function apply(text: string, rules: readonly Rule[]): string {
  let scrubbed = text;
  for (const [pattern, replacement] of rules) scrubbed = scrubbed.replace(pattern, replacement);
  return scrubbed;
}

/** One string, cut to length, with URL queries removed and every rule applied. */
export function scrubText(text: string): string {
  return apply(prepare(text), RULES);
}

/** A stack frame's file, module or function name: queries removed, and only the frame rules. */
export function scrubFrameText(text: string): string {
  return apply(prepare(text), FRAME_RULES);
}
