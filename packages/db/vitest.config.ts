import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Tests never read .env files, so no DATABASE_URL can reach them.
  envDir: false,
  resolve: {
    alias: [
      // Next.js resolves 'server-only' itself; tests run as server code, so
      // they get an empty module, as Next's server bundles do.
      {
        find: 'server-only',
        replacement: fileURLToPath(new URL('./test/support/server-only.ts', import.meta.url)),
      },
    ],
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Each test file starts its own in-process Postgres (PGlite), which takes
    // a second or two to load and migrate.
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
