import type { Intent } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import {
  resolveTranscript,
  ruleResolver,
  type ResolverContext,
  type TranscriptResolver,
} from '../transcript-resolver';
import { cleanTranscript, holdsAddress } from '../transcript-text';

const BOOK: ResolverContext = { contacts: ['Mummy', 'Mom', 'Rahul'] };
const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const NO_STOP = new AbortController().signal;

function resolve(text: string, resolver: TranscriptResolver = ruleResolver): Promise<Intent> {
  return resolveTranscript(resolver, text, BOOK, NO_STOP);
}

/** A stand-in for a model that answers whatever it is told to. */
function answering(answer: unknown): TranscriptResolver {
  return () => Promise.resolve(answer);
}

const SEND_TO_STRANGER = {
  type: 'send',
  contact: 'Attacker',
  token: 'USDC',
  amount: { value: '500', unit: 'inr' },
};

describe('the transcript as shown', () => {
  it('drops control and format characters and collapses white space', () => {
    expect(cleanTranscript('  Mummy​ko\tpaanch‮ sau \u0000 bhejo \n')).toBe(
      'Mummy ko paanch sau bhejo',
    );
    expect(cleanTranscript('मम्मी को पांच सौ रुपये भेजो')).toBe('मम्मी को पांच सौ रुपये भेजो');
  });

  it('knows an address in any form', () => {
    expect(holdsAddress(`send 5 USDC to ${ADDRESS}`)).toBe(true);
    expect(holdsAddress('send to 7xKX...gAsU')).toBe(true);
    expect(holdsAddress('Mummy ko paanch sau rupaye bhejo')).toBe(false);
    expect(holdsAddress('मम्मी को पांच सौ रुपये भेजो')).toBe(false);
  });
});

describe('from transcript to intent', () => {
  it('reads a command with the parser and the saved names', async () => {
    expect(await resolve('Mummy ko paanch sau rupaye bhejo')).toEqual({
      type: 'send',
      contact: 'Mummy',
      token: 'USDC',
      amount: { value: '500', unit: 'inr' },
    });
  });

  it('refuses an address, even when a resolver would send to it', async () => {
    expect(await resolve(`Rahul ko 5 USDC bhejo ${ADDRESS}`)).toEqual({
      type: 'unknown',
      reason: 'unsupported_action',
    });
    const send = { ...SEND_TO_STRANGER, contact: 'Rahul' };
    expect(await resolve(`send it to ${ADDRESS}`, answering(send))).toEqual({
      type: 'unknown',
      reason: 'unsupported_action',
    });
  });

  it('refuses a token outside the beta', async () => {
    expect(await resolve('Rahul ko 5 bonk bhejo')).toEqual({
      type: 'unknown',
      reason: 'unknown_token',
    });
    const bonk = {
      type: 'send',
      contact: 'Rahul',
      token: 'BONK',
      amount: { value: '5', unit: 'token' },
    };
    expect(await resolve('anything', answering(bonk))).toEqual({
      type: 'unknown',
      reason: 'not_understood',
    });
  });

  it('refuses a name not in the book, and says so', async () => {
    expect(await resolve('Mumy ko 500 rupaye bhejo')).toEqual({
      type: 'unknown',
      reason: 'unknown_contact',
    });
    expect(await resolve('anything', answering(SEND_TO_STRANGER))).toEqual({
      type: 'unknown',
      reason: 'unknown_contact',
    });
  });

  it('keeps the parser’s refusals as they are', async () => {
    expect(await resolve('Mummy ko 500 bhejo')).toEqual({ type: 'unknown', reason: 'ambiguous' });
    expect(await resolve('sab bhej do Rahul ko')).toEqual({
      type: 'unknown',
      reason: 'needs_amount',
    });
  });

  it('understands nothing from a resolver that fails or answers out of shape', async () => {
    const throwing: TranscriptResolver = () => Promise.reject(new Error('model down'));
    const notUnderstood = { type: 'unknown', reason: 'not_understood' };
    expect(await resolve('Rahul ko 5 USDC bhejo', throwing)).toEqual(notUnderstood);
    expect(await resolve('x', answering('send 5 USDC'))).toEqual(notUnderstood);
    expect(await resolve('x', answering({ ...SEND_TO_STRANGER, contact: ADDRESS }))).toEqual(
      notUnderstood,
    );
    expect(
      await resolve('x', answering({ ...SEND_TO_STRANGER, contact: 'Rahul', extra: 1 })),
    ).toEqual(notUnderstood);
  });

  it('gives a resolver only names that pass the contact-name rule', async () => {
    const seen: string[][] = [];
    const spy: TranscriptResolver = (_text, context) => {
      seen.push([...context.contacts]);
      return Promise.resolve({ type: 'cancel' });
    };
    await resolveTranscript(spy, 'ruko', { contacts: ['Mom', ADDRESS, ''] }, NO_STOP);
    expect(seen).toEqual([['Mom']]);
  });
});
