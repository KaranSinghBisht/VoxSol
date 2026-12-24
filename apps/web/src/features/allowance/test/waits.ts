import { vi } from 'vitest';
import type { Page } from '@/testing/open-page';
import { moment } from '@/testing/settle';
import type { LiteNode } from './lite-node';

/** The page's timers run at once from here, so a wait between two looks is not a real one. */
export function fakeWaits(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}

/** Lets blocks go by, and the page look again. */
export async function outlive(node: LiteNode, page: Page, blocks: bigint): Promise<void> {
  node.pass(blocks);
  await page.act(() => vi.advanceTimersByTimeAsync(2_000));
}

/** As many looks as the page's own waits get in settle.ts: on a busy machine a hash takes a while. */
const LOOKS = 2_000;

/** After `fakeWaits`: lets the page's own waits go by until `ready` says so. */
export async function inTime(page: Page, ready: () => boolean): Promise<void> {
  for (let looks = 0; looks < LOOKS && !ready(); looks += 1) {
    await page.act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      await moment();
    });
  }
  if (!ready()) throw new Error(`It never came. The screen says: ${page.words()}`);
}

/** The same, until the screen says this. */
export function says(page: Page, words: string): Promise<void> {
  return inTime(page, () => page.words().includes(words));
}
