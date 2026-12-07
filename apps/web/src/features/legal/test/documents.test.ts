import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import {
  LEGAL_DIRECTORY,
  LEGAL_DOCUMENTS,
  parseDocument,
  type LegalDocument,
} from '../document.ts';
import { MarkdownError } from '../inline.ts';
import type { Block } from '../markdown.ts';

const LOCALES = ['en', 'hi'] as const;
const FILES = LEGAL_DOCUMENTS.flatMap((name) => LOCALES.map((locale) => ({ name, locale })));

/** The disclaimer has no "last updated" line. */
const DATED = FILES.filter((file) => file.name !== 'disclaimer');

async function source(name: string, locale: string): Promise<string> {
  return await readFile(path.join(LEGAL_DIRECTORY, `${name}.${locale}.md`), 'utf8');
}

/** The shape of a document: what kinds of blocks, in what order, and how big each list and table is. */
function outline(document: LegalDocument): string[] {
  return document.blocks.map((block: Block) => {
    switch (block.kind) {
      case 'heading':
        return `h${String(block.level)}`;
      case 'paragraph':
        return `p${String(block.lines.length)}`;
      case 'list':
        return `list${String(block.items.length)}`;
      case 'table':
        return `table${String(block.header.length)}x${String(block.rows.length)}`;
    }
  });
}

describe('the published documents', () => {
  it.each(FILES)('$name.$locale parses and has a title', async ({ name, locale }) => {
    const document = parseDocument(await source(name, locale));
    expect(document.title).not.toBe('');
  });

  it.each(FILES)('$name.$locale has no review notes, draft line or placeholder', async (file) => {
    const text = await source(file.name, file.locale);
    expect(text).not.toContain('[CHECK');
    expect(text).not.toMatch(/^DRAFT\b/m);
    // A link is the only use of "[", and the documents have none.
    expect(text).not.toContain('[');
    expect(text).not.toContain('\u2014');
  });

  it.each(DATED)('$name.$locale shows the 2 December 2026 date', async ({ name, locale }) => {
    const text = await source(name, locale);
    expect(text).toContain(locale === 'en' ? '2 December 2026' : '2 दिसंबर 2026');
  });

  it.each(LEGAL_DOCUMENTS)('%s has the same sections in English and Hindi', async (name) => {
    const [english, hindi] = await Promise.all(
      LOCALES.map(async (locale) => parseDocument(await source(name, locale))),
    );
    if (english === undefined || hindi === undefined) throw new Error('missing document');
    // Same kinds of blocks in the same order, so a paragraph or row dropped from one language shows up.
    expect(outline(hindi)).toEqual(outline(english));
  });

  it('counts the "##" sections: the terms have 20 and the privacy notice 11', async () => {
    const terms = parseDocument(await source('terms', 'en'));
    const privacy = parseDocument(await source('privacy', 'en'));
    const sections = (document: LegalDocument) =>
      outline(document).filter((part) => part === 'h2').length;
    expect([sections(terms), sections(privacy)]).toEqual([20, 11]);
  });
});

describe('the footer', () => {
  it.each([
    ['en', en],
    ['hi', hi],
  ] as const)('repeats the %s disclaimer wording exactly', async (locale, messages) => {
    const document = parseDocument(await source('disclaimer', locale));
    const paragraphs = document.blocks.flatMap((block) =>
      block.kind === 'paragraph'
        ? [
            block.lines
              .flat()
              .map((inline) => inline.text)
              .join(''),
          ]
        : [],
    );
    expect(paragraphs[0]).toBe(messages.Footer.risk);
    expect(messages.Footer.operator.replace('<link>{email}</link>', 'support@voxsol.app')).toBe(
      paragraphs[1],
    );
  });
});

describe('parseDocument', () => {
  it('needs a "#" heading first', () => {
    expect(() => parseDocument('text only')).toThrow(MarkdownError);
  });

  it('allows one "#" heading', () => {
    expect(() => parseDocument('# One\n\n# Two')).toThrow(MarkdownError);
  });
});
