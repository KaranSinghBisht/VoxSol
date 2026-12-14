import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHOICE_BUTTON } from '@/ui/styles';

const SRC = fileURLToPath(new URL('../../..', import.meta.url));

describe('who it can pay', () => {
  it('shows who is chosen: every pressed button in setup is a choice button', () => {
    const steps = readFileSync(join(SRC, 'features/allowance/setup/steps.tsx'), 'utf8');
    const pressed = steps.match(/aria-pressed=/g) ?? [];
    const styled = steps.match(/className=\{`?\$?\{?CHOICE_BUTTON/g) ?? [];
    expect(pressed.length).toBeGreaterThan(1);
    expect(styled.length).toBe(pressed.length);
  });

  it('gives a chosen button its own border and ground', () => {
    expect(CHOICE_BUTTON).toContain('aria-pressed:border-primary');
    expect(CHOICE_BUTTON).toContain('aria-pressed:bg-primary/15');
  });
});
