import type { Intent } from '@voxsol/intents';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { SECTIONS } from '@/features/auth/section-switch';
import { describeBalanceDiff } from '@voxsol/spoken-preview';
import { createCommandHandoff } from '../command-handoff';
import { heardWords } from '../heard-words';
import type { PlaybackFailure } from '../playback';
import type { TalkFailure } from '../push-to-talk';
import { SAMPLE_SWAP } from '../sample-swap';
import { fromWirePreview } from '../wire-preview';

const CATALOGS = { en, hi } as const;
const EM_DASH = String.fromCodePoint(0x2014);

function keysOf(node: unknown, prefix = ''): string[] {
  if (typeof node !== 'object' || node === null) return [prefix];
  return Object.entries(node).flatMap(([key, value]) =>
    keysOf(value, prefix === '' ? key : `${prefix}.${key}`),
  );
}

const TALK_FAILURES: readonly TalkFailure[] = [
  'mic_denied',
  'mic_unavailable',
  'too_short',
  'daily_limit',
  'budget_spent',
  'rate_limited',
  'not_heard',
  'unavailable',
  'signed_out',
];
const PLAYBACK_FAILURES: readonly PlaybackFailure[] = [
  'daily_limit',
  'budget_spent',
  'rate_limited',
  'name_unspoken',
  'unavailable',
];

const INTENTS: readonly Intent[] = [
  { type: 'send', contact: 'Mom', token: 'USDC', amount: { value: '5', unit: 'token' } },
  { type: 'send', contact: 'Mom', token: 'USDC', amount: { value: '500', unit: 'inr' } },
  { type: 'swap', from: 'SOL', to: 'USDC', amount: { value: '0.5', unit: 'token' } },
  { type: 'swap', from: 'USDC', to: 'SOL', amount: { value: '10', unit: 'usd' } },
  { type: 'quote', from: 'SOL', to: 'USDC', amount: { value: '1', unit: 'token' } },
  { type: 'quote', from: 'USDC', to: 'SOL', amount: { value: '1000', unit: 'inr' } },
  { type: 'get_price', token: 'SOL' },
  { type: 'get_portfolio' },
  { type: 'cancel' },
];

describe('the voice section’s words', () => {
  it('exist in English and Hindi with the same keys, and no em dash', () => {
    expect(keysOf(hi.Voice).sort()).toEqual(keysOf(en.Voice).sort());
    expect(JSON.stringify(en.Voice)).not.toContain(EM_DASH);
    expect(JSON.stringify(hi.Voice)).not.toContain(EM_DASH);
    expect(SECTIONS).toContain('voice');
    expect(Object.keys(en.Sections)).not.toContain('voice');
  });

  it('label the voice as AI in both languages', () => {
    expect(en.Voice.aiLabel).toContain('AI voice');
    expect(hi.Voice.aiLabel).toContain('AI आवाज़');
    expect(en.Voice.player.play).toContain('AI voice');
    expect(hi.Voice.player.play).toContain('AI आवाज़');
  });

  it.each(Object.keys(CATALOGS) as (keyof typeof CATALOGS)[])(
    'say every reading, failure and pause (%s)',
    (locale) => {
      const t = createTranslator({ locale, messages: CATALOGS[locale], namespace: 'Voice' });
      for (const intent of INTENTS) {
        const words = heardWords(intent);
        if (words.key === 'unknown') throw new Error('not a reading');
        const text = t(words.key, { ...words.values });
        expect(text).not.toContain('Voice.');
        expect(text).not.toMatch(/[{}]/);
      }
      for (const reason of TALK_FAILURES) expect(t(`failed.${reason}`)).not.toContain('Voice.');
      for (const reason of PLAYBACK_FAILURES) {
        expect(t(`player.failed.${reason}`)).not.toContain('Voice.');
      }
      expect(t('paused.daily_limit')).toBe(t('failed.daily_limit'));
      expect(t('listening', { seconds: 3, max: 15 })).toMatch(/3.*15|15.*3/);
    },
  );
});

describe('what the parser understood, in words', () => {
  it('reads amounts exactly as the intent holds them, with their unit', () => {
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'Voice' });
    const said = INTENTS.map((intent) => {
      const words = heardWords(intent);
      return words.key === 'unknown' ? '' : t(words.key, { ...words.values });
    });
    expect(said).toEqual([
      'Send 5 USDC to Mom.',
      'Send ₹500 in USDC to Mom.',
      'Swap 0.5 SOL for USDC.',
      'Swap $10 of USDC for SOL.',
      'How much USDC you would get for 1 SOL.',
      'How much SOL you would get for ₹1000 of USDC.',
      'The price of SOL.',
      'Your balances.',
      'Stop.',
    ]);
  });

  it('keeps the parser’s refusal as its reason', () => {
    expect(heardWords({ type: 'unknown', reason: 'unknown_contact' })).toEqual({
      key: 'unknown',
      reason: 'unknown_contact',
    });
  });
});

describe('the example preview', () => {
  it.each(['en', 'hi'] as const)(
    'has words and speech from the library, with no digits in speech (%s)',
    (lang) => {
      const diff = fromWirePreview(SAMPLE_SWAP);
      expect(describeBalanceDiff(diff, lang, 'text')).toContain('0.01 SOL');
      expect(describeBalanceDiff(diff, lang, 'speech')).not.toMatch(/[0-9]/);
    },
  );
});

describe('the hand-off to Send and Swap', () => {
  it('reads twice without changing anything, then clears once', () => {
    const handoff = createCommandHandoff('did:privy:a');
    expect(handoff.peek('did:privy:a', 'send')).toBeNull();
    handoff.put('send', 'Mom ko 5 USDC bhejo');
    expect(handoff.owner).toBe('did:privy:a');
    expect(handoff.peek('did:privy:a', 'send')).toBe('Mom ko 5 USDC bhejo');
    expect(handoff.peek('did:privy:a', 'send')).toBe('Mom ko 5 USDC bhejo');
    handoff.clear('did:privy:a', 'send');
    expect(handoff.peek('did:privy:a', 'send')).toBeNull();
  });

  it('never gives one user the previous user’s words, and another user clears nothing', () => {
    const handoff = createCommandHandoff('did:privy:a');
    handoff.put('send', 'Mom ko 5 USDC bhejo');
    expect(handoff.peek('did:privy:b', 'send')).toBeNull();
    handoff.clear('did:privy:b', 'send');
    expect(handoff.peek('did:privy:a', 'send')).toBe('Mom ko 5 USDC bhejo');
  });

  it('binds the words to their screen: another target reads and clears nothing', () => {
    const handoff = createCommandHandoff('did:privy:a');
    handoff.put('send', 'Mom ko 5 USDC bhejo');
    expect(handoff.peek('did:privy:a', 'swap')).toBeNull();
    handoff.clear('did:privy:a', 'swap');
    expect(handoff.peek('did:privy:a', 'send')).toBe('Mom ko 5 USDC bhejo');
  });

  it('holds nothing for a hand-off with no owner', () => {
    const handoff = createCommandHandoff(null);
    handoff.put('send', 'Mom ko 5 USDC bhejo');
    expect(handoff.peek(null, 'send')).toBeNull();
    expect(handoff.peek('did:privy:a', 'send')).toBeNull();
  });
});
