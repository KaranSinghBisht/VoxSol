// The Swig these tests run against is the build swig-live.json pins, or, when
// Swig has not published the pinned build's source, the one the file names as
// its test copy. So a new pin cannot land without saying what was tested.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';
import * as z from 'zod';

import { fixturePath } from './harness/svm';

const Hash = z.string().regex(/^[0-9a-f]{64}$/);
const Pinned = z.object({
  executableHash: Hash,
  testCopy: z.object({ executableHash: Hash, why: z.string().min(1) }).optional(),
});

/** The hash Solana's verifiers compare: the program without its trailing zero bytes. */
function executableHash(binary: Buffer): string {
  let end = binary.length;
  while (end > 0 && binary[end - 1] === 0) {
    end -= 1;
  }
  return createHash('sha256').update(binary.subarray(0, end)).digest('hex');
}

it('is the pinned Swig build, or the test copy the pin names', () => {
  const pinned = Pinned.parse(
    JSON.parse(readFileSync(new URL('../swig-live.json', import.meta.url), 'utf8')),
  );
  const expected = pinned.testCopy?.executableHash ?? pinned.executableHash;
  expect(executableHash(readFileSync(fixturePath('swig.so')))).toBe(expected);
});
