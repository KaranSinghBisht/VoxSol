import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as db from '../src/index.ts';

const ROOT = new URL('../', import.meta.url);

function filesUnder(dir: URL): URL[] {
  return readdirSync(dir).flatMap((name) => {
    const url = new URL(name, dir);
    return statSync(url).isDirectory() ? filesUnder(new URL(`${name}/`, dir)) : [url];
  });
}

const SOURCES = [
  ...filesUnder(new URL('src/', ROOT)),
  ...filesUnder(new URL('scripts/', ROOT)),
].filter((url) => url.pathname.endsWith('.ts'));

function relative(url: URL): string {
  return url.pathname.slice(ROOT.pathname.length);
}

describe('the package boundary', () => {
  it("exports one entry point, and it imports 'server-only' before anything else", () => {
    const manifest = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8')) as {
      exports: Record<string, string>;
    };
    expect(manifest.exports).toEqual({ '.': './src/index.ts' });
    const source = readFileSync(new URL('src/index.ts', ROOT), 'utf8');
    const firstImport = /^(import|export) .*$/m.exec(source)?.[0];
    expect(firstImport).toBe("import 'server-only';");
  });

  it('runs raw SQL text in one place only: the migration runner, for files from migrations/', () => {
    const users = SOURCES.filter((url) => /\.unsafe\(/.test(readFileSync(url, 'utf8'))).map(
      relative,
    );
    expect(users).toEqual(['src/migrate/runner.ts']);
  });

  it('never writes to the console', () => {
    const users = SOURCES.filter((url) => /\bconsole\./.test(readFileSync(url, 'utf8'))).map(
      relative,
    );
    expect(users).toEqual([]);
  });
});

/** Exported functions that touch no user's rows, and why. */
const NOT_ABOUT_A_USER = new Set([
  'createDb', // makes a pool
  'parseDatabaseUrl', // reads configuration
  'inTransaction', // runs the caller's own queries
  'createInvite', // an operator's job; tied to no user until redeemed
  'writeAppLog', // app logs never name a user
  'pruneAppLogs', // deletes by age only
  'upsertUser', // takes the verified Privy ID and returns the user's own row
  'auditHash', // pure
  'auditMessage', // pure
  'canonicalJson', // pure
  'contactNameKey', // pure
]);

describe('user scoping', () => {
  it("takes the user's ID as the second argument of every exported function that reads or writes user rows", () => {
    const functions = Object.entries(db as Record<string, unknown>).flatMap(([name, value]) =>
      typeof value === 'function' && !Function.prototype.toString.call(value).startsWith('class')
        ? [{ name, source: Function.prototype.toString.call(value) }]
        : [],
    );
    const unscoped = functions
      .filter(({ name }) => !NOT_ABOUT_A_USER.has(name))
      .filter(({ source }) => {
        const parameters = /\(([^)]*)\)/.exec(source)?.[1] ?? '';
        return parameters.split(',').map((part) => part.trim())[1] !== 'userId';
      })
      .map(({ name }) => name);
    expect(functions.length).toBeGreaterThan(30);
    expect(unscoped).toEqual([]);
  });
});
