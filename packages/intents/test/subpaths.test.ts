// Node types for this file only: the package's own code must stay free of Node APIs.
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const PACKAGE_ROOT = new URL('../', import.meta.url);

const { exports: EXPORTS } = JSON.parse(
  readFileSync(new URL('package.json', PACKAGE_ROOT), 'utf8'),
) as { exports: Record<string, string> };

/** `from '...'` in an import or export, and bare `import '...'`. Prettier keeps single quotes. */
const SPECIFIER = /\bfrom\s+'([^']+)'|^import\s+'([^']+)'/gm;

function specifiersOf(file: URL): string[] {
  const source = readFileSync(file, 'utf8');
  return [...source.matchAll(SPECIFIER)].map((match) => match[1] ?? match[2] ?? '');
}

/** The packages a module pulls in, following its relative imports. */
function packagesPulledIn(file: URL, seen = new Set<string>()): string[] {
  if (seen.has(file.href)) return [];
  seen.add(file.href);
  return specifiersOf(file).flatMap((specifier) =>
    specifier.startsWith('.')
      ? packagesPulledIn(new URL(`${specifier}.ts`, file), seen)
      : [specifier],
  );
}

describe('subpath exports', () => {
  const subpaths = Object.entries(EXPORTS).filter(([subpath]) => subpath !== '.');

  it('export the token registry and the contact-name rule', () => {
    expect(EXPORTS).toMatchObject({
      './contact-name': './src/contact-name.ts',
      './tokens': './src/tokens.ts',
    });
  });

  it.each(subpaths)('%s pulls in no package, so no zod', (_subpath, target) => {
    expect(packagesPulledIn(new URL(target, PACKAGE_ROOT))).toEqual([]);
  });

  it('sees zod behind the root entry, so the check above can see an import', () => {
    expect(packagesPulledIn(new URL(EXPORTS['.'] ?? '', PACKAGE_ROOT))).toContain('zod');
  });
});
