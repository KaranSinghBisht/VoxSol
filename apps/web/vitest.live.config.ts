import { defineConfig } from 'vitest/config';
import base from './vitest.config.ts';

/**
 * The rehearsals on mainnet, with JUPITER_API_KEY and HELIUS_API_KEY in the
 * environment: `pnpm rehearse`. Never part of `pnpm test`, since they call
 * the network; they only read, and sign and send nothing. Run them before a
 * release, and whenever Jupiter or a node changes something.
 */
export default defineConfig({
  ...base,
  // One file at a time: they share the free Jupiter and Helius keys, whose
  // per-second limits turn parallel files into refusals that are not ours.
  test: {
    ...base.test,
    include: ['live/**/*.live.ts'],
    // These do ask the network; the guard in src/testing/no-network.ts is for `pnpm test`.
    setupFiles: [],
    testTimeout: 120_000,
    fileParallelism: false,
  },
});
