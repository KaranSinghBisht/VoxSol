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
  test: { ...base.test, include: ['live/**/*.live.ts'], testTimeout: 120_000 },
});
