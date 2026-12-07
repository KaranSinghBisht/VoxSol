/** What the legal documents use inside a line: plain text, bold and links. */
export type Inline =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'strong'; readonly text: string }
  | { readonly kind: 'link'; readonly href: string; readonly text: string };

/**
 * Thrown for anything the documents are not meant to contain. A document that
 * uses a construct this renderer does not know fails the build and the tests;
 * it is never shown wrongly or dropped. The message names the line and the
 * construct, and says what an editor can do.
 */
export class MarkdownError extends Error {
  constructor(construct: string, line: string) {
    super(`Line "${line}" has ${construct}: rewrite the line or extend features/legal/inline.ts`);
    this.name = 'MarkdownError';
  }
}

const LINK = /^\[([^[\]*`<>\\]+)\]\(([^()\s]+)\)/;
const SAME_SITE_PATH = /^\/(?![/\\])[^\s\\]*$/;
const MAILTO = /^mailto:[^\s@?#]+@[^\s@?#]+$/;
/** Characters that start Markdown or HTML this renderer does not support. */
const UNSUPPORTED = /[*`<>\\[\]]/;
/**
 * Underscore, strikethrough and entity forms. A lone "_", "~" or "&" is plain
 * text (privacy_officer@example.com, ~₹1, Procter & Gamble, a URL with "&").
 */
const EMPHASIS =
  /__|(?<![\p{L}\p{N}_])_(?=[^\s_])[^_]*[^\s_]_(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])_[^\s_]_(?![\p{L}\p{N}_])/u;
const STRIKETHROUGH = /~~/;
const ENTITY = /&(?:#\d+|#x[\da-f]+|\w+);/i;

/** Links go to https: addresses, mailto: addresses and paths on this site. Nothing else. */
export function assertSafeHref(href: string): void {
  if (SAME_SITE_PATH.test(href) || MAILTO.test(href)) return;
  if (href.startsWith('https://') && URL.canParse(href) && new URL(href).protocol === 'https:') {
    return;
  }
  throw new MarkdownError(
    'a link that does not go to https:, mailto: or a path on this site',
    href,
  );
}

interface Read {
  readonly inline: Inline;
  readonly next: number;
}

function readStrong(line: string, start: number): Read {
  const end = line.indexOf('**', start + 2);
  const text = end === -1 ? '' : line.slice(start + 2, end);
  if (text === '' || text !== text.trim() || UNSUPPORTED.test(text)) {
    throw new MarkdownError(
      'bold text that is empty, unclosed, padded or holds other markup',
      line,
    );
  }
  return { inline: { kind: 'strong', text }, next: end + 2 };
}

function readLink(line: string, start: number): Read {
  const match = LINK.exec(line.slice(start));
  if (match?.[1] === undefined || match[2] === undefined) {
    throw new MarkdownError('a "[" that is not a [text](address) link', line);
  }
  assertSafeHref(match[2]);
  return {
    inline: { kind: 'link', href: match[2], text: match[1] },
    next: start + match[0].length,
  };
}

function readMarkup(line: string, index: number, plain: string): Read {
  if (line.startsWith('**', index)) return readStrong(line, index);
  // An image is "![", and this renderer has no images.
  if (line.charAt(index) === '[' && !plain.endsWith('!')) return readLink(line, index);
  throw new MarkdownError(`the unsupported character "${line.charAt(index)}"`, line);
}

function assertNoLookalikes(line: string): void {
  if (EMPHASIS.test(line)) throw new MarkdownError('underscore emphasis', line);
  if (STRIKETHROUGH.test(line)) throw new MarkdownError('strikethrough', line);
  if (ENTITY.test(line)) throw new MarkdownError('an HTML entity', line);
}

/** One line of a document. */
export function parseInline(line: string): Inline[] {
  assertNoLookalikes(line);
  const result: Inline[] = [];
  let plain = '';
  let index = 0;
  while (index < line.length) {
    if (!UNSUPPORTED.test(line.charAt(index))) {
      plain += line.charAt(index);
      index += 1;
      continue;
    }
    const { inline, next } = readMarkup(line, index, plain);
    if (plain !== '') result.push({ kind: 'text', text: plain });
    plain = '';
    result.push(inline);
    index = next;
  }
  if (plain !== '') result.push({ kind: 'text', text: plain });
  return result;
}
