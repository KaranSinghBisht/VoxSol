import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ALLOWANCE_ENABLED } from '../enabled';

const SRC = fileURLToPath(new URL('../../..', import.meta.url));

function leaves(value: unknown, prefix: string): string[] {
  if (typeof value === 'string') return [prefix];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) =>
    leaves(item, prefix === '' ? key : `${prefix}.${key}`),
  );
}

describe('the setup flag', () => {
  it('stays off, and the sheet is not imported while it is off', () => {
    expect(ALLOWANCE_ENABLED).toBe(false);
    const entry = readFileSync(join(SRC, 'features/allowance/setup/entry.tsx'), 'utf8');
    const home = readFileSync(join(SRC, 'features/auth/signed-in-view.tsx'), 'utf8');
    const flag = entry.indexOf('if (!ALLOWANCE_ENABLED) return null');
    const loaded = entry.indexOf("import('./sheet')");
    expect(flag).toBeGreaterThan(-1);
    expect(loaded).toBeGreaterThan(flag);
    expect(entry).not.toMatch(/from ['"]\.\/sheet['"]/);
    expect(home).toContain('setup/entry');
    expect(home).not.toContain('setup/sheet');
  });

  it('uses the same Allowance.setup keys in English and Hindi, with no banned wording', () => {
    const en = JSON.parse(readFileSync(join(SRC, '../messages/en.json'), 'utf8')) as {
      Allowance: { setup: { card: string; intro: Record<string, string> } };
    };
    const hi = JSON.parse(readFileSync(join(SRC, '../messages/hi.json'), 'utf8')) as {
      Allowance: unknown;
    };
    expect(en.Allowance.setup.card).toBe('Let an AI spend for you, within limits');
    expect(Object.keys(en.Allowance.setup.intro)).toEqual(['1', '2', '3', '4']);
    const enSetup = (en.Allowance as { setup: unknown }).setup;
    const hiSetup = (hi.Allowance as { setup: unknown }).setup;
    expect(leaves(enSetup, '')).toEqual(leaves(hiSetup, ''));
    const blob = JSON.stringify(enSetup) + JSON.stringify(hiSetup);
    expect(blob).not.toMatch(/safe|guaranteed|risk-free|\u2014/);
  });
});
