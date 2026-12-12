import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Tests never read .env files.
  envDir: false,
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
