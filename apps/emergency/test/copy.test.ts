import { describe, expect, it } from 'vitest';
import { PAGE_CODES } from '../src/codes';
import { en } from '../src/copy/en';
import { hi } from '../src/copy/hi';
import type { Copy } from '../src/copy/types';

const DASH = '\u2014';

function sentences(copy: Copy): string[] {
  const role = {
    id: 1,
    root: false,
    all: false,
    manage: false,
    programs: ['Jupiter'],
    tokens: [{ name: 'USDC', amount: '1' }],
    contacts: [],
  };
  return [
    copy.title,
    copy.intro,
    copy.refusal('money_elsewhere'),
    copy.refusal('transfer_not_home'),
    copy.refusal('sol_not_home'),
    copy.refusal('rent_not_home'),
    copy.roleLine(role),
    copy.stopWords({ removed: [1], kept: [0], moreRemain: true, feeSol: '0.000015' }),
    copy.homeWords({
      feeSol: '0.000015',
      tokens: [{ name: 'USDC', amount: '1' }],
      sol: '0.1',
      wrappedSol: '0.2',
      opens: [],
      stays: ['account', 'rent'],
      claimerBlocked: false,
    }),
    copy.none('https://solana-rpc.publicnode.com'),
    copy.solo('https://rpc.example'),
    copy.framed,
    copy.following('stop', 'sig'),
    copy.settled('home', 'expired', 'sig', 'https://solana-rpc.publicnode.com'),
    copy.settled('stop', 'final', 'sig', 'https://solana-rpc.publicnode.com'),
    copy.settled('stop', 'failed', 'sig', 'https://solana-rpc.publicnode.com'),
    copy.finalAlone('https://rpc.example', 'sig'),
    copy.maybeSent('sig'),
    copy.refusal('wallet_unsure'),
    copy.signing,
  ];
}

describe('copy', () => {
  it('has a sentence for every code the page can show, in both languages', () => {
    for (const code of PAGE_CODES) {
      expect(en.refusal(code).length).toBeGreaterThan(code.length);
      expect(hi.refusal(code).length).toBeGreaterThan(code.length);
      expect(en.refusal(code)).not.toBe(hi.refusal(code));
    }
  });

  it('names the node when it says nothing was found or a signature is final', () => {
    const node = 'https://solana-rpc.publicnode.com';
    expect(en.none(node)).toContain(node);
    expect(hi.none(node)).toContain(node);
    expect(en.settled('stop', 'final', 'sig', node)).toContain(node);
    expect(hi.settled('stop', 'final', 'sig', node)).toContain(node);
  });

  it('does not say more than the page knows once something may have been signed', () => {
    // These can be the next words after a signed transaction whose fate is unknown.
    for (const code of ['chain_unavailable', 'unavailable']) {
      expect(en.refusal(code)).toContain('Nothing new was');
      expect(hi.refusal(code)).not.toContain('कुछ हस्ताक्षर नहीं हुआ');
    }
    expect(en.signing).toContain('Once you approve, it is sent');
    expect(en.following('stop', 'sig')).toContain('This page has not seen it become final');
    // A second Stop fails when the first one landed, so a failure is not proof the AI is still on.
    expect(en.settled('stop', 'failed', 'sig', 'node')).not.toContain('is still on');
    expect(en.settled('stop', 'failed', 'sig', 'node')).toContain('treat the allowance as on');
  });

  it('does not use an em dash in the sentences it returns', () => {
    for (const line of [...sentences(en), ...sentences(hi)]) expect(line).not.toContain(DASH);
  });
});
