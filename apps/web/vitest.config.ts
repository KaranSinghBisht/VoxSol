import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  // Tests never read .env files: they behave the same as CI, and the
  // secrets in .env.local stay out of the test process.
  envDir: false,
  resolve: {
    alias: [
      // The app's "@/..." imports, as tsconfig.json's paths map them.
      { find: /^@\//, replacement: here('./src/') },
      // Next.js resolves 'server-only' itself (see next/types/global.d.ts).
      // Tests run as server code, so they get the empty module Next gives server bundles.
      { find: 'server-only', replacement: 'next/dist/compiled/server-only/empty.js' },
      // A page is drawn on the server, so it gets next-intl's server half, which
      // reads the app's own request config, as next-intl's plugin sets it up.
      {
        find: 'next-intl/server',
        replacement: here('./node_modules/next-intl/dist/esm/development/server.react-server.js'),
      },
      { find: 'next-intl/config', replacement: here('./src/testing/intl-config.ts') },
    ],
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/testing/no-network.ts'],
    // next-intl's ESM imports 'next/server' without an extension, which Node can't resolve; Vite can.
    server: { deps: { inline: ['next-intl'] } },
    // Route tests start an in-process Postgres and do real signature checks.
    // On a machine running several suites at once they passed alone and
    // timed out together at the 5-second default, so the limits are wide. A
    // test that hangs still fails; no test may wait on the clock to pass.
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
