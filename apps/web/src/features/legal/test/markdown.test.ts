import { describe, expect, it } from 'vitest';
import { MarkdownError, parseInline } from '../inline.ts';
import { parseMarkdown } from '../markdown.ts';

describe('parseMarkdown: what the documents use', () => {
  it('reads "#" and "##" headings', () => {
    expect(parseMarkdown('# Title\n\n## 1. Part')).toEqual([
      { kind: 'heading', level: 1, content: [{ kind: 'text', text: 'Title' }] },
      { kind: 'heading', level: 2, content: [{ kind: 'text', text: '1. Part' }] },
    ]);
  });

  it('keeps a line break inside a paragraph and splits paragraphs at a blank line', () => {
    const blocks = parseMarkdown('first line\nsecond line\n\nnext paragraph');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ kind: 'paragraph' });
    expect(blocks[0] && 'lines' in blocks[0] ? blocks[0].lines : []).toHaveLength(2);
  });

  it('reads "- " lists', () => {
    expect(parseMarkdown('- one\n- **two**')).toEqual([
      {
        kind: 'list',
        items: [[{ kind: 'text', text: 'one' }], [{ kind: 'strong', text: 'two' }]],
      },
    ]);
  });

  it('reads a table, with or without padding in the separator row', () => {
    const plain = parseMarkdown('| A | B |\n|---|---|\n| 1 | 2 |');
    const padded = parseMarkdown('| A   | B   |\n| --- | --- |\n| 1   | 2   |');
    expect(plain).toEqual(padded);
    expect(plain[0]).toMatchObject({ kind: 'table' });
    expect(plain[0] && 'rows' in plain[0] ? plain[0].rows : []).toEqual([
      [[{ kind: 'text', text: '1' }], [{ kind: 'text', text: '2' }]],
    ]);
  });

  it('reads bold text in the middle of a line', () => {
    expect(parseInline('a **b** c')).toEqual([
      { kind: 'text', text: 'a ' },
      { kind: 'strong', text: 'b' },
      { kind: 'text', text: ' c' },
    ]);
  });

  it('keeps Devanagari, the rupee sign and quotes as they are', () => {
    expect(parseInline('₹10,000 "हिंदी" support@voxsol.app।')).toEqual([
      { kind: 'text', text: '₹10,000 "हिंदी" support@voxsol.app।' },
    ]);
  });
});

describe('parseInline: text that only looks like markup', () => {
  it.each([
    ['privacy_officer@example.com'],
    ['Procter & Gamble'],
    ['about ~₹1 a day'],
    ['https://voxsol.app/a_b?x=1&y=2'],
    ['snake_case_name and _leading only'],
    ['a & b; c'],
  ])('keeps "%s" as plain text', (text) => {
    expect(parseInline(text)).toEqual([{ kind: 'text', text }]);
  });

  it('says which line and what to do', () => {
    expect(() => parseInline('some _italic_ text')).toThrow(
      'Line "some _italic_ text" has underscore emphasis: rewrite the line or extend features/legal/inline.ts',
    );
  });
});

describe('parseInline: links', () => {
  it.each([
    ['https://voxsol.app/en/terms'],
    ['mailto:support@voxsol.app'],
    ['/en/privacy'],
    ['/privacy#rights'],
  ])('accepts %s', (href) => {
    expect(parseInline(`[text](${href})`)).toEqual([{ kind: 'link', href, text: 'text' }]);
  });

  it.each([
    ['javascript:alert%281%29'],
    ['JavaScript:alert%281%29'],
    ['data:text/html,hello'],
    ['//evil.example/path'],
    ['http://voxsol.app'],
    ['//evil.example'],
    ['/\\evil.example'],
    ['tel:+911234567890'],
    ['voxsol.app'],
    ['mailto:'],
  ])('refuses %s', (href) => {
    expect(() => parseInline(`[text](${href})`)).toThrow(MarkdownError);
  });
});

describe('parseMarkdown: constructs it does not know', () => {
  it.each([
    ['a third-level heading', '### Deep'],
    ['a heading with no space', '#Title'],
    ['an ordered list', '1. one\n2. two'],
    ['a "*" list', '* one'],
    ['a nested list', '- one\n  - two'],
    ['a block quote', '> quoted'],
    ['a code fence', '```\ncode\n```'],
    ['inline code', 'use `this`'],
    ['italic text', 'some *italic* text'],
    ['raw HTML', 'a <b>bold</b> word'],
    ['an image', '![alt](https://voxsol.app/x.png)'],
    ['a link with no address', '[text] more'],
    ['unclosed bold', 'a **bold'],
    ['a backslash escape', 'a \\* b'],
    ['a rule', '---'],
    ['a paragraph right after a list', '- one\ntext'],
    ['a paragraph right after a table', '| A |\n|---|\n| 1 |\ntext'],
    ['a table with no separator row', '| A |\n| 1 |'],
    ['a table row with a different cell count', '| A | B |\n|---|---|\n| 1 |'],
    ['an aligned table column', '| A |\n|:---|\n| 1 |'],
    ['trailing spaces', 'a line  '],
    ['an indented line', '    indented'],
    ['underscore emphasis', 'some _italic_ text'],
    ['underscore emphasis at the start of a line', '_italic_ text'],
    ['double underscore bold', 'some __bold__ text'],
    ['strikethrough', 'some ~~struck~~ text'],
    ['an HTML entity', 'fish &amp; chips'],
    ['a numeric HTML entity', 'fish &#38; chips'],
    ['bold with padding inside', 'a ** spaced ** b'],
    ['a table separator with fewer columns', '| A | B |\n|---|\n| 1 | 2 |'],
    ['a table separator with more columns', '| A |\n|---|---|\n| 1 |'],
    ['a list inside a list item', '- - x'],
    ['a heading inside a list item', '- # x'],
    ['a closing-hash heading', '## Title ##'],
    ['a setext heading with dashes', 'Title\n--'],
    ['a setext heading with equals signs', 'Title\n=='],
  ])('throws for %s', (_name, source) => {
    expect(() => parseMarkdown(source)).toThrow(MarkdownError);
  });
});
