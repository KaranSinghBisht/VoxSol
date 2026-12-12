import { describe, expect, it } from 'vitest';
import { chooseRpc, PUBLIC_NODE } from '../src/rpc/choose';

describe('chooseRpc', () => {
  it('uses PublicNode when the field is empty', () => {
    expect(chooseRpc('')).toEqual({
      ok: true,
      url: PUBLIC_NODE,
      origin: 'https://solana-rpc.publicnode.com',
    });
    expect(chooseRpc('   ').ok).toBe(true);
  });

  it('accepts an https node and keeps a key in the query', () => {
    const chosen = chooseRpc('https://example.com/rpc?api-key=abc');
    expect(chosen.ok).toBe(true);
    if (!chosen.ok) return;
    expect(chosen.origin).toBe('https://example.com');
    expect(chosen.url).toContain('api-key=abc');
  });

  it('rejects http', () => {
    expect(chooseRpc('http://example.com')).toEqual({ ok: false, code: 'rpc_rejected' });
  });

  it('rejects a user name and a password', () => {
    expect(chooseRpc('https://user@example.com').ok).toBe(false);
    expect(chooseRpc('https://user:secret@example.com').ok).toBe(false);
  });

  it('rejects a fragment and text that is not an address', () => {
    expect(chooseRpc('https://example.com/#key').ok).toBe(false);
    expect(chooseRpc('not a node').ok).toBe(false);
  });
});
