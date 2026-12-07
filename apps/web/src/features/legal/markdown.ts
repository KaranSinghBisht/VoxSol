import { MarkdownError, parseInline, type Inline } from './inline.ts';

/**
 * The small part of Markdown the legal documents use: "#" and "##" headings,
 * paragraphs (a line break inside one is kept), "- " lists, tables, **bold**
 * and [links](https://example.com). Everything else throws a MarkdownError.
 */
export type Block =
  | { readonly kind: 'heading'; readonly level: 1 | 2; readonly content: readonly Inline[] }
  | { readonly kind: 'paragraph'; readonly lines: readonly (readonly Inline[])[] }
  | { readonly kind: 'list'; readonly items: readonly (readonly Inline[])[] }
  | {
      readonly kind: 'table';
      readonly header: readonly (readonly Inline[])[];
      readonly rows: readonly (readonly (readonly Inline[])[])[];
    };

interface Read {
  readonly block: Block;
  readonly next: number;
}

const HEADING = /^(#+) (\S.*)$/;
const TABLE_SEPARATOR = /^\|(?:\s*-{3,}\s*\|)+$/;
/** Line starts that mean Markdown this renderer does not support. */
const UNSUPPORTED_START = /^(?:\s|>|[-*+]\s|\d+[.)]\s|`{3}|~{3}|-+$|=+$|#)/;

function lineAt(lines: readonly string[], index: number): string {
  return lines[index] ?? '';
}

function assertPlainLine(line: string): void {
  if (UNSUPPORTED_START.test(line) || /\s$/.test(line)) {
    throw new MarkdownError('an unsupported line start or a trailing space', line);
  }
}

function readHeading(line: string, index: number): Read {
  const match = HEADING.exec(line);
  const level = match?.[1]?.length;
  if (match?.[2] === undefined || (level !== 1 && level !== 2)) {
    throw new MarkdownError('a heading that is not "#" or "##" followed by a space', line);
  }
  // Section numbers like "1. Part" are fine here, so only a trailing space is checked.
  if (/\s$/.test(match[2]) || /\s#+$/.test(match[2])) {
    throw new MarkdownError('a heading that ends with a space or a closing "#"', line);
  }
  return { block: { kind: 'heading', level, content: parseInline(match[2]) }, next: index + 1 };
}

function startsOtherBlock(line: string): boolean {
  return line.startsWith('#') || line.startsWith('- ') || line.startsWith('|');
}

function readParagraph(lines: readonly string[], start: number): Read {
  const parsed: Inline[][] = [];
  let index = start;
  while (index < lines.length && lineAt(lines, index) !== '') {
    const line = lineAt(lines, index);
    if (index > start && startsOtherBlock(line)) break;
    assertPlainLine(line);
    parsed.push(parseInline(line));
    index += 1;
  }
  return { block: { kind: 'paragraph', lines: parsed }, next: index };
}

/** Whatever follows a list or a table must be a blank line, so nothing is read as a lazy continuation. */
function assertBlankAfter(lines: readonly string[], next: number, what: string): void {
  if (next < lines.length && lineAt(lines, next) !== '') {
    throw new MarkdownError(
      `text straight after a ${what} (add a blank line)`,
      lineAt(lines, next),
    );
  }
}

function readList(lines: readonly string[], start: number): Read {
  const items: Inline[][] = [];
  let index = start;
  while (index < lines.length && lineAt(lines, index).startsWith('- ')) {
    const text = lineAt(lines, index).slice(2);
    assertPlainLine(text);
    items.push(parseInline(text));
    index += 1;
  }
  assertBlankAfter(lines, index, 'list');
  return { block: { kind: 'list', items }, next: index };
}

function splitRow(line: string): Inline[][] {
  if (!line.startsWith('|') || !line.endsWith('|') || /\s$/.test(line)) {
    throw new MarkdownError('a table row that does not start and end with "|"', line);
  }
  return line
    .slice(1, -1)
    .split('|')
    .map((cell) => parseInline(cell.trim()));
}

function readTable(lines: readonly string[], start: number): Read {
  let end = start;
  while (end < lines.length && lineAt(lines, end).startsWith('|')) end += 1;
  assertBlankAfter(lines, end, 'table');
  const rows = lines.slice(start, end);
  if (rows.length < 2 || !TABLE_SEPARATOR.test(lineAt(rows, 1))) {
    throw new MarkdownError('a table without a header row and a "|---|" separator', rows[0] ?? '');
  }
  const header = splitRow(lineAt(rows, 0));
  if (splitRow(lineAt(rows, 1)).length !== header.length) {
    throw new MarkdownError(
      'a separator row with another column count than the header',
      lineAt(rows, 1),
    );
  }
  const body = rows.slice(2).map(splitRow);
  if (body.some((row) => row.length !== header.length)) {
    throw new MarkdownError('a table row with another cell count than the header', lineAt(rows, 0));
  }
  return { block: { kind: 'table', header, rows: body }, next: end };
}

function readBlock(lines: readonly string[], index: number): Read {
  const line = lineAt(lines, index);
  if (line.startsWith('#')) return readHeading(line, index);
  if (line.startsWith('- ')) return readList(lines, index);
  if (line.startsWith('|')) return readTable(lines, index);
  return readParagraph(lines, index);
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.split('\n');
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    if (lineAt(lines, index) === '') {
      index += 1;
      continue;
    }
    const { block, next } = readBlock(lines, index);
    blocks.push(block);
    index = next;
  }
  return blocks;
}
