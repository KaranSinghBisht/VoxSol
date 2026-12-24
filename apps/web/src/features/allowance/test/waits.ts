import { vi } from 'vitest';
import type { Page } from '@/testing/open-page';
import { moment } from '@/testing/settle';
import { nodesBusy, type LiteNode } from './lite-node';

/** What a test drives: a page, or one of its hooks. */
interface Driven {
  readonly act: (work: () => unknown) => Promise<void>;
}

/** The page's timers run at once from here, so a wait between two looks is not a real one. */
export function fakeWaits(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}

/** Hashes and signatures under way. Another thread makes them, so on a busy machine they take a while. */
let computing = 0;

type Work = (...input: readonly unknown[]) => Promise<unknown>;

for (const name of ['digest', 'sign', 'verify', 'importKey', 'exportKey', 'generateKey'] as const) {
  const real = Reflect.get(SubtleCrypto.prototype, name) as Work;
  const counted = async function (this: SubtleCrypto, ...input: readonly unknown[]) {
    computing += 1;
    try {
      return await real.apply(this, input as unknown[]);
    } finally {
      computing -= 1;
    }
  };
  Reflect.set(SubtleCrypto.prototype, name, counted);
}

const busy = (): boolean => nodesBusy() || computing > 0;

/** As many looks as the page's own waits get in settle.ts. */
const LOOKS = 2_000;
/**
 * How much of the page's time goes by at each look: none while a node is
 * answering or the browser is computing, or a busy machine would seem to the
 * page like a network gone quiet, or storage that does not answer.
 */
const step = (): number => (busy() ? 0 : 500);

/**
 * After `fakeWaits`: lets the page's own waits go by until `ready` says so.
 * `pace` says how much of its time goes by at each look.
 */
export async function inTime(
  on: Driven,
  ready: () => boolean,
  pace: () => number = step,
): Promise<void> {
  for (let looks = 0; looks < LOOKS && !ready(); looks += 1) {
    await on.act(async () => {
      await vi.advanceTimersByTimeAsync(pace());
      await moment();
    });
  }
  if (!ready()) throw new Error('What the test waited for never came.');
}

/** The same, until the screen says this. */
export async function says(page: Page, words: string, pace?: () => number): Promise<void> {
  const said = () => page.words().includes(words);
  await inTime(page, said, pace).catch(() => undefined);
  if (!said()) throw new Error(`The screen never said ${words}. It says: ${page.words()}`);
}

/** Time with blocks in it, as on the real chain: for a page that counts them from a start of its own. */
export function inBlocks(node: LiteNode): () => number {
  return () => {
    if (!busy()) node.pass(25n);
    return step();
  };
}

/**
 * Lets blocks go by, and the page look again, for a test to say what has not
 * changed. It waits for the third look to begin: the first may have begun
 * before the blocks, and the second has then been answered.
 */
export async function outlive(node: LiteNode, on: Driven, blocks: bigint): Promise<void> {
  if (blocks > 0n) node.pass(blocks);
  const looks = () => node.calls.filter((method) => method === 'getEpochInfo').length;
  const enough = looks() + 3;
  await inTime(on, () => looks() >= enough);
}

/**
 * Presses a button while the network is slow: the node takes what is sent and
 * holds it back, until `node.land()` or `node.hold = false`. A screen says a
 * step is sent once it is signed, a moment before the node has it, so this
 * waits for both, and what a test does to the chain next happens to that step.
 */
export async function pressHeld(
  node: LiteNode,
  page: Page,
  button: string,
  words: string,
): Promise<void> {
  const before = node.sent.length;
  const ready = () => node.sent.length > before && page.words().includes(words);
  node.hold = true;
  await page.press(button);
  await (vi.isFakeTimers() ? inTime(page, ready) : page.until(ready));
}

/**
 * Closes a page in the middle of something. A browser stops a closed page at
 * once. Here a question it had already asked is still answered, so this waits
 * for that, or it would hear of what the test does to the chain next.
 */
export async function closes(page: Page): Promise<void> {
  await page.leave();
  for (let quiet = 0; quiet < 3; quiet = busy() ? 0 : quiet + 1) await moment();
}
