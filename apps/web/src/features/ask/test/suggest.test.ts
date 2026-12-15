import { EVAL_RECORDS } from '@voxsol/commands/eval';
import type { Intent } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { commandText } from '../command-text';
import { readAsk } from '../read-ask';
import { needsModel, suggestedBy } from '../suggest';

const NAMES = ['Mummy', 'Rahul Verma', 'Sol', 'मम्मी'];
const rulesOn = (text: string) => readAsk(text, { contacts: NAMES }, true);

function send(over: Partial<Extract<Intent, { type: 'send' }>> = {}): Intent {
  return {
    type: 'send',
    contact: 'mummy',
    token: 'USDC',
    amount: { value: '0.5', unit: 'usd' },
    ...over,
  };
}

describe('when the model is asked', () => {
  it('never for any of the 160 test commands: the rules settle every one', () => {
    const sent = EVAL_RECORDS.filter((record) =>
      needsModel(readAsk(record.text, record.context, true), true),
    );
    expect(sent.map((record) => record.text)).toEqual([]);
  });

  it('only for words the rules understood nothing of, with the names ready', () => {
    const free = rulesOn('what am I worth right now');
    expect(needsModel(free, true)).toBe(true);
    expect(needsModel(free, false)).toBe(false);
    for (const text of ['send mummy some money', 'send 5 usdc to Nobody', 'stake 1 SOL']) {
      expect(needsModel(rulesOn(text), true), text).toBe(false);
    }
  });
});

describe('a payment or swap the model suggests', () => {
  it('becomes a plain command the rules read back, with the name as it is saved', () => {
    const said = 'shoot mummy half a dollar of usdc';
    expect(commandText(send(), NAMES, said)).toBe('send $0.5 of USDC to Mummy');
    expect(
      commandText(send({ amount: { value: '250', unit: 'inr' } }), NAMES, 'mummy ko 250 do'),
    ).toBe('send ₹250 of USDC to Mummy');
    expect(
      commandText(
        { type: 'swap', from: 'SOL', to: 'USDC', amount: { value: '0.02', unit: 'token' } },
        NAMES,
        'get rid of 0.02 solana',
      ),
    ).toBe('swap 0.02 SOL to USDC');
  });

  it('keeps an amount the model wrote with trailing zeros', () => {
    const said = 'pay mummy';
    for (const [value, plain] of [
      ['0.20', '0.2'],
      ['1.50', '1.5'],
      ['2.0', '2'],
      ['100', '100'],
    ] as const) {
      const command = commandText(send({ amount: { value, unit: 'token' } }), NAMES, said);
      expect(command, value).toBe(`send ${plain} USDC to Mummy`);
    }
  });

  it('is dropped when the person is not saved, or not in the words', () => {
    const said = 'shoot mummy half a dollar of usdc';
    expect(commandText(send({ contact: 'Papa' }), NAMES, 'pay papa half a dollar')).toBeNull();
    expect(commandText(send({ contact: 'Rahul Verma' }), NAMES, said)).toBeNull();
    // Another script is another name, and "Sol" is not in "solana".
    expect(commandText(send({ contact: 'मम्मी' }), NAMES, said)).toBeNull();
    expect(commandText(send({ contact: 'Sol' }), NAMES, 'half a dollar of solana')).toBeNull();
  });

  it('waits for a yes, in the rules’ own words; nothing else does', () => {
    const said = 'shoot mummy half a dollar of usdc';
    const rules = rulesOn(said);
    const next = suggestedBy(send(), said, NAMES, rules);
    expect(next).toMatchObject({
      kind: 'confirm',
      command: 'send $0.5 of USDC to Mummy',
      reading: { target: 'send', words: { key: 'reading.send_money' } },
    });
    expect(suggestedBy({ type: 'get_portfolio' }, said, NAMES, rules)).toMatchObject({
      kind: 'answer',
      reading: { intent: { type: 'get_portfolio' } },
    });
    for (const dropped of [null, send({ contact: 'Papa' })]) {
      expect(suggestedBy(dropped, said, NAMES, rules)).toEqual({ kind: 'answer', reading: rules });
    }
  });
});
