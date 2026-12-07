import 'server-only';

/**
 * Just enough XML for SDN.XML, tolerant of the changes a publisher could
 * make without changing the schema: a namespace prefix on any element,
 * attributes in either quote style, spaces before a closing ">", comments,
 * CDATA sections, entities, and child elements inside a value.
 */

/** An optional namespace prefix, such as "sdn:". */
const PREFIX = String.raw`(?:[A-Za-z_][\w.-]*:)?`;
/** Attributes, each quoted with " or ', so a ">" inside a value can't end the tag. */
const ATTRIBUTES = String.raw`(?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*\s*`;

/** `<name ...>content</name >`, prefix and attributes allowed; the content is group 1. */
export function elementPattern(name: string, flags = ''): RegExp {
  return new RegExp(
    String.raw`<${PREFIX}${name}${ATTRIBUTES}>([\s\S]*?)<\/${PREFIX}${name}\s*>`,
    flags,
  );
}

/** An opening tag of `name`, prefix and attributes allowed. */
export function openTagPattern(name: string, flags = ''): RegExp {
  return new RegExp(String.raw`<${PREFIX}${name}${ATTRIBUTES}>`, flags);
}

/** The closing tag of `name` at the very end of the text, after any spaces. */
export function closesWith(text: string, name: string): boolean {
  return new RegExp(String.raw`<\/${PREFIX}${name}\s*>\s*$`).test(text);
}

const COMMENT_OR_CDATA = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>/g;
const TAG = /<[^>]*>/g;
const ENTITY = /&(?:#(\d{1,7})|#x([0-9A-Fa-f]{1,6})|(amp|lt|gt|quot|apos));/g;
const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/**
 * An element's text, as XML defines it: the text of everything inside,
 * child elements included, with comments dropped, CDATA taken literally and
 * entities decoded everywhere else.
 */
export function textContent(raw: string): string {
  let text = '';
  let last = 0;
  for (const match of raw.matchAll(COMMENT_OR_CDATA)) {
    text += decodeEntities(raw.slice(last, match.index).replace(TAG, ''));
    text += match[1] ?? '';
    last = match.index + match[0].length;
  }
  return text + decodeEntities(raw.slice(last).replace(TAG, ''));
}

/**
 * Invisible formatting characters (Unicode category Cf): zero-width space,
 * soft hyphen, word joiner, byte order mark and the like. None belongs in
 * an address, and one inside a value would hide it from both the parser and
 * the text scan, so both remove them after decoding entities.
 */
const INVISIBLE = /\p{Cf}/gu;

export function stripInvisible(text: string): string {
  return text.replace(INVISIBLE, '');
}

/**
 * Decodes numeric references and the five predefined entities. Anything
 * else is left as written, so it can't be mistaken for part of an address.
 */
export function decodeEntities(text: string): string {
  return text.replace(ENTITY, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return NAMED[name] ?? whole;
    const code = decimal === undefined ? Number.parseInt(hex ?? '', 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
