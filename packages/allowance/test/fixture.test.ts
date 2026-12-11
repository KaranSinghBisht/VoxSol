// The Swig these tests run against is the build swig-live.json pins, so a new
// pin cannot land without the binary it names.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { fixturePath } from './harness/svm';

/** The hash Solana's verifiers compare: the program without its trailing zero bytes. */
function executableHash(binary: Buffer): string {
  let end = binary.length;
  while (end > 0 && binary[end - 1] === 0) {
    end -= 1;
  }
  return createHash('sha256').update(binary.subarray(0, end)).digest('hex');
}

it('is the pinned Swig build', () => {
  const pinned: unknown = JSON.parse(
    readFileSync(new URL('../swig-live.json', import.meta.url), 'utf8'),
  );
  const binary = readFileSync(fixturePath('swig.so'));
  expect(pinned).toMatchObject({ executableHash: executableHash(binary) });
});
