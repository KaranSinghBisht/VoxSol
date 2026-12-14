import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';

/**
 * On 14 Dec 2026 the owner asked for a payment from the AI allowance. Home's
 * "Use in Send" put his words in Send's command box, and its "Read it"
 * started a send from the main wallet at once, so the allowance's offer
 * under the form never showed. A typed command now fills the form, as
 * Swap's box already did, and only the form starts a send.
 */

const SRC = fileURLToPath(new URL('../../..', import.meta.url));
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8');

describe("Send's command box", () => {
  it('fills the form and starts nothing', () => {
    const box = read('features/send/command-box.tsx');
    expect(box).toMatch(/readonly onRead: \(choice: SendChoice\) => void/);
    expect(box).not.toMatch(/onSend/);
    expect(box).toMatch(/setNote\(\{ kind: 'filled' \}\);\s*onRead\(reading\.choice\)/);
  });

  it('leaves one way to start a send: the form, which carries the allowance offer', () => {
    const section = read('features/send/send-section.tsx');
    expect(section.match(/controller\.start\(/g)?.length).toBe(1);
    expect(section).toMatch(/function startAsked\([\s\S]*?controller\.start\(/);
    expect(section).toMatch(/onRead=\{\(choice\) => \{\s*setTyped\(/);
    expect(section).toMatch(/filled=\{typed\?\.choice \?\? ask\?\.filled \?\? null\}/);
    expect(section).toMatch(
      /key=\{`\$\{String\(ask\?\.generation \?\? 0\)\}-\$\{String\(typed\?\.n \?\? 0\)\}`\}/,
    );
  });

  it('says where the choice went, in both languages, for Send and Swap', () => {
    expect(en.Send.commandFilled).toMatch(/^Filled in above\./);
    expect(en.Swap.commandFilled).toMatch(/^Filled in above\./);
    expect(hi.Send.commandFilled).toMatch(/^ऊपर/);
    expect(hi.Swap.commandFilled).toMatch(/^ऊपर/);
  });
});
