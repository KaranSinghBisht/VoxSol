import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SECTIONS } from '@/features/auth/section-switch';

const SRC = fileURLToPath(new URL('../../..', import.meta.url));
const VIEW = join(SRC, 'features/auth/signed-in-view.tsx');
/** The view's screens that load on demand. */
const LATER = join(SRC, 'features/auth/later-sections.tsx');
const EXIT = join(SRC, 'features/allowance/exit');

const FORBIDDEN = [
  'planSetup',
  'planPay',
  'planTrade',
  'planTopUpFloat',
  'planRefillPark',
  'planRefillRewrite',
  'planReplaceDevice',
  'getAddRoleInstruction',
] as const;

function isTest(path: string): boolean {
  return (
    path.includes(`${sep}test${sep}`) || path.endsWith('.test.ts') || path.endsWith('.test.tsx')
  );
}

function asSource(path: string): string | null {
  const options = [
    path,
    `${path}.ts`,
    `${path}.tsx`,
    join(path, 'index.ts'),
    join(path, 'index.tsx'),
  ];
  for (const option of options) {
    if (!existsSync(option)) continue;
    if (!statSync(option).isFile()) continue;
    if (option.endsWith('.d.ts')) continue;
    return option;
  }
  return null;
}

function specsOf(source: string): string[] {
  const specs: string[] = [];
  const from = /(?:import|export)\s+(?:type\s+)?[\s\S]*?\sfrom\s+['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(from)) {
    const spec = match[1];
    if (spec !== undefined) specs.push(spec);
  }
  const dynamic = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of source.matchAll(dynamic)) {
    const spec = match[1];
    if (spec !== undefined) specs.push(spec);
  }
  return specs;
}

function resolveSpec(fromFile: string, spec: string): string | null {
  if (spec.startsWith('@/')) return asSource(join(SRC, spec.slice(2)));
  if (spec.startsWith('.')) return asSource(resolve(dirname(fromFile), spec));
  return null;
}

function namesOf(source: string): string[] {
  const names: string[] = [];
  const pattern = /(?:import|export)\s+(?:type\s+)?\{([\s\S]*?)\}\s*from/g;
  for (const match of source.matchAll(pattern)) {
    const body = match[1];
    if (body === undefined) continue;
    for (const part of body.split(',')) {
      const bare =
        part
          .trim()
          .replace(/^type\s+/, '')
          .split(/\s+as\s+/)[0] ?? '';
      if (/^[A-Za-z_$][\w$]*$/.test(bare)) names.push(bare);
    }
  }
  return names;
}

/** The sheet behind the flag is the way in. This boundary stops at the entry the view is allowed to import. */
function setupBody(path: string): boolean {
  const marker = `${sep}allowance${sep}setup${sep}`;
  return path.includes(marker) && !path.endsWith(`${sep}setup${sep}entry.tsx`);
}

/**
 * Send and Swap may import the flag slot and the pure helpers. The live sheet,
 * which is the way in for a payment, stays behind that slot's dynamic import.
 * Exit still reads the two helpers it renders, so those stay in the walk.
 */
function spendBody(path: string): boolean {
  const marker = `${sep}allowance${sep}spend${sep}`;
  if (!path.includes(marker)) return false;
  const kept = [
    `${sep}spend${sep}offer-slot.tsx`,
    `${sep}spend${sep}offer-fill.ts`,
    `${sep}spend${sep}offer-props.ts`,
    `${sep}spend${sep}left-lines.ts`,
    `${sep}spend${sep}amount-text.ts`,
  ];
  return !kept.some((suffix) => path.endsWith(suffix));
}

function walk(start: string, skip: (path: string) => boolean = () => false): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const path = queue.pop();
    if (path === undefined || seen.has(path) || isTest(path) || skip(path)) continue;
    seen.add(path);
    const source = readFileSync(path, 'utf8');
    for (const spec of specsOf(source)) {
      const next = resolveSpec(path, spec);
      if (next !== null) queue.push(next);
    }
  }
  return seen;
}

function exitSources(): string[] {
  return readdirSync(EXIT)
    .filter((name) => name.endsWith('.ts') || name.endsWith('.tsx'))
    .map((name) => join(EXIT, name));
}

describe('the exit boundary', () => {
  it('keeps the section switch where it was', () => {
    expect([...SECTIONS]).toEqual(['home', 'send', 'swap', 'activity', 'contacts', 'voice']);
  });

  it('loads the exit on demand and does not reach a way in', () => {
    const later = readFileSync(LATER, 'utf8');
    expect(later).toContain("import('@/features/allowance/exit/exit-section')");
    for (const source of [later, readFileSync(VIEW, 'utf8')]) {
      expect(source).not.toMatch(/from\s+['"]@\/features\/allowance\/exit\/exit-section['"]/);
    }
    const fromView = walk(VIEW, (path) => setupBody(path) || spendBody(path));
    expect(fromView).toContain(LATER);
    expect([...fromView].some((path) => path.endsWith(`${sep}exit-section.tsx`))).toBe(true);
    const reached = new Set(fromView);
    for (const path of exitSources()) {
      if (reached.has(path)) continue;
      for (const item of walk(path)) reached.add(item);
    }
    for (const path of reached) {
      const source = readFileSync(path, 'utf8');
      for (const name of FORBIDDEN)
        expect(namesOf(source), `${name} in ${path}`).not.toContain(name);
    }
    for (const path of exitSources()) {
      const source = readFileSync(path, 'utf8');
      expect(source, path).not.toMatch(/\bplanStopAi\b/);
      expect(source, path).not.toMatch(/\ballowanceLock\b/);
      expect(source, path).not.toMatch(/\bjournalAllows\b/);
      expect(source, path).not.toMatch(/\bjournalFailureBlocks\b/);
      expect(source, path).not.toMatch(/\bfetch\s*\(/);
      expect(source, path).not.toMatch(/\bdescribeError\b/);
      expect(source, path).not.toMatch(/by:\s*['"]device['"]/);
      expect(source, path).not.toContain('0.01');
    }
  });
});
