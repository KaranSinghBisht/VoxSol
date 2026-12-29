// @ts-check
import js from '@eslint/js';
import nextVitals from 'eslint-config-next/core-web-vitals';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores([
    '**/.next/',
    '**/out/',
    '**/build/',
    '**/dist/',
    '**/coverage/',
    '**/next-env.d.ts',
    '.omc/',
    '.claude/',
  ]),

  js.configs.recommended,

  // Next.js, React, hooks and accessibility rules, for the web app only.
  {
    files: ['apps/web/**/*.{js,jsx,mjs,ts,tsx}'],
    extends: [nextVitals],
    settings: { next: { rootDir: 'apps/web/' } },
  },

  // TypeScript everywhere, with type information.
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },

  // House rules from the engineering guide.
  {
    rules: {
      eqeqeq: ['error', 'always'],
      'no-console': 'error',
      // `import { z }` brings every message zod has in 63 languages into the browser: 72 KB.
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "ImportDeclaration[importKind!='type'][source.value='zod'] > ImportSpecifier[importKind!='type']",
          message: "Write `import * as z from 'zod'`, so only what is used is downloaded.",
        },
      ],
      'max-depth': ['error', 4],
      'max-lines': ['error', { max: 800, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 50, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    // A describe() block is a test file's outline, not a function to keep short.
    files: ['**/test/**/*.{ts,tsx}'],
    rules: { 'max-lines-per-function': 'off' },
  },

  prettier,
]);
