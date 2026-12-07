import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locale } from 'next-intl';
import { MarkdownError } from './inline.ts';
import { parseMarkdown, type Block } from './markdown.ts';

export const LEGAL_DOCUMENTS = ['terms', 'privacy', 'disclaimer'] as const;
export type LegalDocumentName = (typeof LEGAL_DOCUMENTS)[number];

export interface LegalDocument {
  /** The document's own "#" heading. */
  readonly title: string;
  readonly blocks: readonly Block[];
}

/** A document must open with its one "#" heading, which the page shows as its h1. */
export function parseDocument(source: string): LegalDocument {
  const blocks = parseMarkdown(source);
  const first = blocks[0];
  if (first?.kind !== 'heading' || first.level !== 1) {
    throw new MarkdownError('A document must open with a "#" heading.');
  }
  if (blocks.some((block, index) => index > 0 && block.kind === 'heading' && block.level === 1)) {
    throw new MarkdownError('A document has one "#" heading.');
  }
  const title = first.content.map((inline) => inline.text).join('');
  return { title, blocks };
}

/** How many "##" sections a document has: the English and Hindi versions must agree. */
export function countSections(document: LegalDocument): number {
  return document.blocks.filter((block) => block.kind === 'heading' && block.level === 2).length;
}

/** The copies of the documents, in apps/web/content/legal/<name>.<locale>.md. */
export const LEGAL_DIRECTORY = path.join(process.cwd(), 'content', 'legal');

export async function loadLegalDocument(
  name: LegalDocumentName,
  locale: Locale,
): Promise<LegalDocument> {
  const source = await readFile(path.join(LEGAL_DIRECTORY, `${name}.${locale}.md`), 'utf8');
  return parseDocument(source);
}
