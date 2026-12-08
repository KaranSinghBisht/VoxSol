import { X509Certificate } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SUPABASE_ROOT_CA } from '../src/tls/supabase-ca.ts';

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
  it("exports the runtime entry point, which imports 'server-only' first, and the test database", () => {
    const manifest = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8')) as {
      exports: Record<string, string>;
    };
    expect(manifest.exports).toEqual({
      '.': './src/index.ts',
      './testing': './test/support/testing.ts',
      './oauth-contract': './test/support/oauth-contract.ts',
    });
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

describe('the database certificate slot', () => {
  it('is empty, or holds a CA certificate whose recorded fingerprint and expiry are its own', () => {
    if (SUPABASE_ROOT_CA === null) return;
    const certificate = new X509Certificate(SUPABASE_ROOT_CA);
    expect(certificate.ca).toBe(true);
    const comment = readFileSync(new URL('src/tls/supabase-ca.ts', ROOT), 'utf8');
    expect(comment).toContain(`SHA-256 fingerprint: ${certificate.fingerprint256}`);
    expect(comment).toContain(`Expires: ${certificate.validTo}`);
  });
});
