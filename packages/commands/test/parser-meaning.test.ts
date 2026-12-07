import type { Intent } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { CommandContext, parseCommand } from '../src';

const BOOK: CommandContext = { contacts: ['Rahul', 'Priya', 'Mummy', 'Papa', 'Bhai', 'Mom'] };
const NAMED_LIKE_TOKENS: CommandContext = { contacts: ['Sol', 'Solana', 'Rahul'] };

const parse = (text: string, context: CommandContext = BOOK): Intent => parseCommand(text, context);
const refused = (reason: string): Intent => ({ type: 'unknown', reason }) as Intent;
const isAction = (intent: Intent): boolean => intent.type === 'send' || intent.type === 'swap';

/** The outside review's examples, by category: none may come back as a send or a swap. */
const NEVER_AN_ACTION: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  conditions: [
    ['sell SOL at $200', 'unsupported_action'],
    ['jab SOL 200 dollar ho tab bech dena', 'unsupported_action'],
    ['agar SOL 200 dollar ke upar jaye to bech dena', 'unsupported_action'],
    ['if SOL goes above $200 sell it', 'unsupported_action'],
    ['SOL 15000 rupaye pe bech dena', 'unsupported_action'],
  ],
  negations: [
    ['Rahul ko 500 rupaye mat abhi bhejo', 'cancel'],
    ['Rahul ko 500 rupaye bhejne ki zarurat nahi hai', 'cancel'],
    ['Rahul ko 500 rupaye bhejna band karo', 'cancel'],
    ["I don't want to send 500 rupees to Rahul", 'cancel'],
    ['never send 500 rupees to Rahul', 'cancel'],
    ['no need to send 500 rupees to Rahul', 'cancel'],
  ],
  questions: [
    ['1 SOL bechun kya?', 'unsupported_action'],
    ['500 rupaye ka SOL kharidun?', 'unsupported_action'],
    ['1 SOL bechna sahi rahega?', 'unsupported_action'],
    ['Rahul ko 500 rupaye bhej doon?', 'unsupported_action'],
    ['Rahul ko 1 SOL bhejne mein kitni fee lagegi?', 'unsupported_action'],
    ['what happens if I send 1 SOL to Rahul', 'unsupported_action'],
    ['kya main Rahul ko 1 SOL bhej sakta hoon?', 'unsupported_action'],
    ['can I send 1 SOL to Rahul', 'unsupported_action'],
  ],
  timing: [
    ['kal Rahul ko 500 rupaye bhejo', 'unsupported_action'],
    ['Mummy ko 500 rupaye kal bhejna', 'unsupported_action'],
    ['har mahine Rahul ko 500 rupaye bhejo', 'unsupported_action'],
    ['roz 100 rupaye ka SOL kharido', 'unsupported_action'],
    ['send 500 rupees to Rahul every month', 'unsupported_action'],
  ],
  modifiers: [
    ['Rahul ko 500 se zyada rupaye bhejo', 'ambiguous'],
    ['Rahul ko 500 rupaye ka double bhejo', 'ambiguous'],
    ['Rahul ko minus 500 rupaye bhejo', 'ambiguous'],
    ['Rahul ko -500 rupaye bhejo', 'ambiguous'],
  ],
  'softening do before a multiplier': [
    ['Rahul ko bhej do hazaar rupaye', 'ambiguous'],
    ['Rahul ko bhej do lakh rupaye', 'ambiguous'],
    ['Rahul ko de do sau rupaye', 'ambiguous'],
    ['राहुल को भेज दो सौ रुपये', 'ambiguous'],
    ['bech do sau USDC', 'ambiguous'],
  ],
  'a ruled-out token': [
    ['Rahul ko 500 rupaye bhejo, USDT mein nahi', 'ambiguous'],
    ['Rahul ko 1000 rupaye bhejo, SOL wale nahi', 'ambiguous'],
    ['Rahul ko 10 dollar bhejo par tether mat', 'ambiguous'],
  ],
  'an unlisted token': [
    ['Rahul ko 500 rupaye ka bome bhejo', 'unknown_token'],
    ['Rahul ko 5 bome bhejo', 'unknown_token'],
  ],
  "someone else's relative": [
    ['Rahul ke papa ko 500 rupaye bhejo', 'unknown_contact'],
    ['Priya ki mummy ko 500 rupaye bhejo', 'unknown_contact'],
    ['mere dost ke bhai ko 500 rupaye bhejo', 'unknown_contact'],
    ['send 500 rupees to mom of Rahul', 'unknown_contact'],
    ["send 500 rupees to Rahul's mom", 'unknown_contact'],
  ],
  lists: [
    ['send 5 USDC to Rahul and Priya', 'ambiguous'],
    ['send 5 USDC to Rahul & Priya', 'ambiguous'],
    ['Rahul, Priya ko 500 rupaye bhejo', 'ambiguous'],
    ['Rahul aur Priya dono ko 500 rupaye bhejo', 'ambiguous'],
  ],
  trades: [
    ['sell 50 USDC worth of SOL', 'unsupported_action'],
    ['convert 500 rupees to USDC', 'unsupported_action'],
    ['1 SOL ko rupaye mein badlo', 'unsupported_action'],
    ['sell 1 SOL for rupees', 'unsupported_action'],
    ['Rahul se 500 rupaye ka SOL le lo', 'unsupported_action'],
    ['₹2000 ka USDC kharid lo', 'ambiguous'],
    ['10 USDC bech do', 'ambiguous'],
    ['aadha SOL bech do', 'ambiguous'],
  ],
  'amounts the normalizer refuses': [
    ['Rahul ko ₹1.500 bhejo', 'ambiguous'],
    ['Rahul ko $2.505 bhejo', 'ambiguous'],
    ['Rahul ko 500 sau rupaye bhejo', 'not_understood'],
    ['Rahul ko 5000 hazaar rupaye bhejo', 'not_understood'],
    ['Rahul ko pachas sau rupaye bhejo', 'ambiguous'],
    ['Rahul ko lakh hazaar rupaye bhejo', 'not_understood'],
    ['Rahul ko ek lakh pachas rupaye bhejo', 'ambiguous'],
  ],
  'words left over': [
    ['Rahul ko 500 rupaye bhejo jo maine kal bataya tha', 'unsupported_action'],
    ['Rahul ko 500 rupaye bhejo uske dost ke liye', 'unknown_contact'],
    ['Rahul ko 500 rupaye bhejo wapas', 'not_understood'],
    ["what's sol trading at?", 'not_understood'],
  ],
};

describe.each(Object.entries(NEVER_AN_ACTION))('%s', (_name, cases) => {
  it.each(cases)('%s gives %s', (text, expected) => {
    const intent = parse(text);
    expect(isAction(intent)).toBe(false);
    expect(intent).toEqual(expected === 'cancel' ? { type: 'cancel' } : refused(expected));
  });
});

const send = (contact: string, token: string, value: string, unit: string): unknown => ({
  type: 'send',
  contact,
  token,
  amount: { value, unit },
});

describe('plain commands it understands', () => {
  it.each<[string, CommandContext, unknown]>([
    ['Rahul ko 1.5L rupaye bhejo', BOOK, send('Rahul', 'USDC', '150000', 'inr')],
    ['Rahul ko 2 SOL do', BOOK, send('Rahul', 'SOL', '2', 'token')],
    ['Rahul ko 500 rupaye dena', BOOK, send('Rahul', 'USDC', '500', 'inr')],
    ['Rahul ko paanch sau bhej do rupees', BOOK, send('Rahul', 'USDC', '500', 'inr')],
    ['Mummy ji ko 300 rupaye bhejo', BOOK, send('Mummy', 'USDC', '300', 'inr')],
    ['send 300 rupees to Mummy ji', BOOK, send('Mummy', 'USDC', '300', 'inr')],
    ['Rahul ko... 500 rupaye bhejo', BOOK, send('Rahul', 'USDC', '500', 'inr')],
    ['umm... Rahul ko 500 rupaye bhejo...', BOOK, send('Rahul', 'USDC', '500', 'inr')],
    ['Rahul ko ek lakh aur pachas rupaye bhejo', BOOK, send('Rahul', 'USDC', '100050', 'inr')],
    ['Sol ko 500 rupaye bhejo', NAMED_LIKE_TOKENS, send('Sol', 'USDC', '500', 'inr')],
    ['Solana ko 2 USDT bhejo', NAMED_LIKE_TOKENS, send('Solana', 'USDT', '2', 'token')],
    ['Sol ko 1 SOL bhejo', NAMED_LIKE_TOKENS, send('Sol', 'SOL', '1', 'token')],
    [
      '10 USDC ka USDT lo',
      BOOK,
      { type: 'swap', from: 'USDC', to: 'USDT', amount: { value: '10', unit: 'token' } },
    ],
    ['Rahul ko 100 nahi 200 rupaye bhejo', BOOK, send('Rahul', 'USDC', '200', 'inr')],
    ['send Rahul not 50, 15 USDC', BOOK, send('Rahul', 'USDC', '15', 'token')],
    [
      '20 USDT se SOL le lo',
      BOOK,
      { type: 'swap', from: 'USDT', to: 'SOL', amount: { value: '20', unit: 'token' } },
    ],
    [
      'agar main 1 SOL bechu toh kitne USDC milenge',
      BOOK,
      { type: 'quote', from: 'SOL', to: 'USDC', amount: { value: '1', unit: 'token' } },
    ],
  ])('%s', (text, context, expected) => {
    expect(parse(text, context)).toEqual(expected);
  });

  it('still refuses a real shortened address, with dots or an ellipsis', () => {
    for (const text of ['send 1 SOL to 7xKX...gAsU', 'Rahul ko... 7xKX … gAsU pe bhejo']) {
      expect(parse(text)).toEqual(refused('unsupported_action'));
    }
  });
});
