import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { CHAIN_FAILURES } from '../json-rpc';

describe('the Chain messages', () => {
  it('has a sentence for exactly the failures the browser RPC reports, in both languages', () => {
    expect(Object.keys(en.Chain).sort()).toEqual([...CHAIN_FAILURES].sort());
    expect(Object.keys(hi.Chain).sort()).toEqual([...CHAIN_FAILURES].sort());
  });

  it('names no endpoint and uses no em dash', () => {
    const text = JSON.stringify([en.Chain, hi.Chain]);
    expect(text).not.toMatch(/https?:|publicnode|helius/i);
    expect(text).not.toContain(String.fromCodePoint(0x2014));
  });
});
