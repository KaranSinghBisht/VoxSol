import { Fragment, type ReactNode } from 'react';
import type { Inline } from './inline.ts';
import { LEGAL_LINK } from './legal-link-style.ts';
import type { Block } from './markdown.ts';

function inlineNodes(content: readonly Inline[]): ReactNode[] {
  return content.map((inline, index) => {
    if (inline.kind === 'text') return inline.text;
    if (inline.kind === 'strong') return <strong key={index}>{inline.text}</strong>;
    // Same-site and mailto: links open as they are; other sites get no referrer or opener.
    const external = inline.href.startsWith('https://');
    return (
      <a
        key={index}
        href={inline.href}
        className={LEGAL_LINK}
        {...(external ? { rel: 'noopener noreferrer' } : {})}
      >
        {inline.text}
      </a>
    );
  });
}

function table(
  block: Extract<Block, { kind: 'table' }>,
  tableLabel: string,
  headingId: string | undefined,
): ReactNode {
  return (
    // A wide table scrolls inside its own box, so the page never scrolls sideways.
    // The box takes keyboard focus so that it can be scrolled without a mouse.
    <div
      role="region"
      {...(headingId === undefined
        ? { 'aria-label': tableLabel }
        : { 'aria-labelledby': headingId })}
      tabIndex={0}
      className="overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <table
        className={`w-full border-collapse text-left ${block.header.length > 2 ? 'min-w-[32rem]' : ''}`}
      >
        <thead className="bg-muted">
          <tr>
            {block.header.map((cell, index) => (
              <th key={index} scope="col" className="px-3 py-2 align-top font-semibold">
                {inlineNodes(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-t border-border">
              {row.map((cell, index) => (
                <td key={index} className="px-3 py-2 align-top">
                  {inlineNodes(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function blockNode(
  block: Block,
  tableLabel: string,
  id: string,
  headingId: string | undefined,
): ReactNode {
  switch (block.kind) {
    case 'heading':
      return block.level === 1 ? (
        <h1 id={id} className="text-3xl font-bold tracking-tight">
          {inlineNodes(block.content)}
        </h1>
      ) : (
        <h2 id={id} className="mt-4 text-xl font-semibold">
          {inlineNodes(block.content)}
        </h2>
      );
    case 'paragraph':
      return (
        <p>
          {block.lines.map((line, index) => (
            <Fragment key={index}>
              {index > 0 && <br />}
              {inlineNodes(line)}
            </Fragment>
          ))}
        </p>
      );
    case 'list':
      return (
        <ul className="flex list-disc flex-col gap-2 pl-6">
          {block.items.map((item, index) => (
            <li key={index}>{inlineNodes(item)}</li>
          ))}
        </ul>
      );
    case 'table':
      return table(block, tableLabel, headingId);
  }
}

/**
 * A parsed document as React elements. No text goes through
 * dangerouslySetInnerHTML. Each table's scroll box is named by the heading of
 * the section it sits in.
 */
export function RenderBlocks({
  blocks,
  tableLabel,
}: {
  readonly blocks: readonly Block[];
  readonly tableLabel: string;
}) {
  return (
    <>
      {blocks.map((block, index) => {
        const owner = blocks.slice(0, index + 1).findLastIndex((b) => b.kind === 'heading');
        const headingId = owner === -1 ? undefined : `legal-block-${String(owner)}`;
        return (
          <Fragment key={index}>
            {blockNode(block, tableLabel, `legal-block-${String(index)}`, headingId)}
          </Fragment>
        );
      })}
    </>
  );
}
