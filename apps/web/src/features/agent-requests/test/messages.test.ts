import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';

const EM_DASH = String.fromCodePoint(0x2014);

/** Every key path under a node, as "a.b". */
function keysOf(node: unknown, prefix = ''): string[] {
  if (typeof node !== 'object' || node === null) return [prefix];
  return Object.entries(node).flatMap(([key, value]) =>
    keysOf(value, prefix === '' ? key : `${prefix}.${key}`),
  );
}

function valuesOf(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (typeof node !== 'object' || node === null) return [];
  return Object.values(node).flatMap(valuesOf);
}

describe('AgentRequests words', () => {
  it('exist in English and Hindi with the same keys, and no em dash', () => {
    expect(keysOf(hi.AgentRequests).sort()).toEqual(keysOf(en.AgentRequests).sort());
    expect(JSON.stringify(en.AgentRequests)).not.toContain(EM_DASH);
    expect(JSON.stringify(hi.AgentRequests)).not.toContain(EM_DASH);
  });

  it('do not say agent to the person using the app', () => {
    const said = [...valuesOf(en.AgentRequests), ...valuesOf(hi.AgentRequests)]
      .join(' ')
      .toLowerCase();
    expect(said).not.toContain('agent');
    expect(en.AgentRequests.whoClaude).toBe('Claude');
    expect(hi.AgentRequests.whoClaude).toBe('Claude');
    expect(en.AgentRequests.review).toBe('Review');
    expect(en.AgentRequests.decline).toBe('No thanks');
  });
});
