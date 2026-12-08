import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Tests never read .env files.
  envDir: false,
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Each test file loads the Swig program into an in-process validator and
    // signs real transactions. Alone that takes well under a second a test;
    // beside other suites it passed the 5-second default, so the limits are
    // wide. A test that hangs still fails.
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
