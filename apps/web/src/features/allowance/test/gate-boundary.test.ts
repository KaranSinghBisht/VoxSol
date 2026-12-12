import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../..', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.name === 'node_modules' || entry.name === '.next') return [];
    if (entry.isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') || path.endsWith('.tsx') ? [path] : [];
  });
}

function isTest(path: string): boolean {
  return (
    path.includes(`${sep}test${sep}`) || path.endsWith('.test.ts') || path.endsWith('.test.tsx')
  );
}

describe('the gate boundary', () => {
  it('keeps minting and the unsigned bytes inside the gate', () => {
    const gate = join(SRC, 'features/allowance/gate');
    const signing = join(SRC, 'features/signing/sign-allowance.ts');
    const device = join(SRC, 'features/signing/sign-device.ts');
    for (const path of sourceFiles(SRC)) {
      const text = readFileSync(path, 'utf8');
      const inside = path.startsWith(gate + sep);
      if (!inside && !isTest(path)) {
        for (const name of ['issuePermit', 'commitExit', 'unsignedWire']) {
          const signingMay = (path === signing || path === device) && name === 'unsignedWire';
          if (!signingMay && text.includes(name)) {
            throw new Error(`${name} is outside the gate: ${path}`);
          }
        }
      }
      if (!isTest(path) && /from\s+['"]litesvm['"]/.test(text)) {
        throw new Error(`litesvm is imported outside a test: ${path}`);
      }
    }
    const signer = readFileSync(signing, 'utf8');
    expect(signer).toContain('unsignedWire');
    expect(signer).toContain('consumePermit');
    expect(signer).toContain('readSignedPermit');
    expect(signer).not.toContain('issuePermit');
    expect(signer).not.toContain('commitExit');
    expect(signer).not.toMatch(/from\s+['"][^'"]*journal['"]/);
    expect(signer).not.toContain('sendTransaction');
    expect(readFileSync(join(gate, 'index.ts'), 'utf8')).not.toContain('consumePermit');
    const deviceSigner = readFileSync(device, 'utf8');
    expect(deviceSigner).toContain('unsignedWire');
    expect(deviceSigner).toContain('consumePermit');
    expect(deviceSigner).toContain('readSignedPermit');
    expect(deviceSigner).not.toContain('issuePermit');
    expect(deviceSigner).not.toContain('promptMfa');
    expect(deviceSigner).not.toContain('sendTransaction');
    expect(deviceSigner).not.toMatch(/from\s+['"][^'"]*journal['"]/);
    for (const path of sourceFiles(gate)) {
      const text = readFileSync(path, 'utf8');
      expect(text, path).not.toMatch(/from\s+['"][^'"]*\/pin['"]/);
      expect(text, path).not.toMatch(/\bALLOWANCE_ENABLED\b/);
      expect(text, path).not.toMatch(/\bswigPin\b/);
      expect(text, path).not.toMatch(/server-only/);
      expect(text, path).not.toMatch(/from\s+['"][^'"]*\/api\//);
      expect(text, path).not.toMatch(/from\s+['"]litesvm['"]/);
    }
  });
});
