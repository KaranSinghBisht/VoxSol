import { defineConfig } from 'vitest/config';
import base from './vitest.config.ts';

/**
 * The fork of mainnet, with JUPITER_API_KEY and HELIUS_API_KEY in the
 * environment: `pnpm rehearse`. Never part of `pnpm test`.
 */
export default defineConfig({
  ...base,
  test: { ...base.test, include: ['live/**/*.live.ts'], testTimeout: 180_000 },
});
