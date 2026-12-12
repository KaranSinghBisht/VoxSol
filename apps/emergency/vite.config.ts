import { defineConfig } from 'vite';

// Relative URLs so one build works at a GitHub project-site path and at a
// user-site root. The modulepreload polyfill is an inline script, which this
// page's Content-Security-Policy does not allow.
export default defineConfig({
  base: './',
  build: {
    modulePreload: false,
    assetsInlineLimit: 0,
  },
});
