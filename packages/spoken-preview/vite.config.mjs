import { join } from 'node:path';
import { defineConfig } from 'vite';

// Library build for npm. to-words stays external; @voxsol/intents is bundled.
// Vite 8 would otherwise emit es and umd, and a .vite/license.md when license is on.
export default defineConfig({
  build: {
    lib: {
      entry: join(import.meta.dirname, 'src/index.ts'),
      formats: ['es'],
      fileName: 'index',
    },
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    minify: false,
    target: 'es2023',
    copyPublicDir: false,
    license: false,
    rolldownOptions: {
      external: [/^to-words(\/.*)?$/],
    },
  },
});
