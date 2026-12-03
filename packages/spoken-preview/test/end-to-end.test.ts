import { Intent, TOKENS, resolveBaseUnits } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import {
  describeBalanceDiff,
  formatTokenAmount,
  type BalanceDiff,
  type Language,
  type OutgoingMovement,
  type PreviewMode,
} from '../src/index';
import { FEE, PAPA_ADDRESS, inr } from './fixtures';

const CONTACT = 'AnantharamanVenkataramanKrishnan';

/** The user's signed address book, reduced to the one contact this payment goes to. */
const ADDRESS_BOOK: ReadonlyMap<string, string> = new Map([[CONTACT, PAPA_ADDRESS]]);

/** The model's tool input for "send 1.5 USDC to AnantharamanVenkataramanKrishnan". */
const MODEL_OUTPUT = {
  type: 'send',
  contact: CONTACT,
  token: 'USDC',
  amount: { value: '1.5', unit: 'token' },
};

/**
 * Follows the payment the way the app will: parse the intent, find the
 * contact in the address book, resolve the amount with the registry's
 * decimals for the token's mint, and build the movement from base units.
 */
function resolvePayment(): OutgoingMovement {
  const intent = Intent.parse(MODEL_OUTPUT);
  if (intent.type !== 'send' || intent.amount.unit !== 'token') {
    throw new Error('Expected a send intent with a token amount.');
  }
  const address = ADDRESS_BOOK.get(intent.contact);
  if (address === undefined) throw new Error('The contact is not in the address book.');
  const { mint, decimals } = TOKENS[intent.token];
  const resolved = resolveBaseUnits(intent.amount.value, decimals);
  if (!resolved.ok) throw new Error(`The amount did not resolve: ${resolved.reason}.`);
  return {
    mint,
    baseUnits: resolved.baseUnits,
    direction: 'out',
    // 1.5 USDC at ₹88.50 each, as the price feed would value it.
    value: inr(132.75),
    counterparty: { kind: 'contact', name: intent.contact, address },
  };
}

describe('end to end: a resolved payment, through the exact confirmation', () => {
  const movement = resolvePayment();
  const diff: BalanceDiff = { movements: [movement], networkFee: FEE };

  it('resolves 1.5 USDC to base units with the registry decimals for the USDC mint', () => {
    expect(TOKENS.USDC.decimals).toBe(6);
    expect(movement).toMatchObject({ mint: TOKENS.USDC.mint, baseUnits: 1_500_000n });
  });

  it('shows on screen exactly the amount the intent asked for', () => {
    expect(formatTokenAmount(movement)).toBe(`${MODEL_OUTPUT.amount.value} ${MODEL_OUTPUT.token}`);
  });

  it.each<[Language, PreviewMode, string]>([
    [
      'en',
      'text',
      'You send 1.5 USDC (about ₹133) to AnantharamanVenkataramanKrishnan (9WzD…AWWM). Network fee: 0.000005 SOL (about ₹0.03).',
    ],
    [
      'hi',
      'text',
      'आप AnantharamanVenkataramanKrishnan (9WzD…AWWM) को 1.5 USDC (लगभग ₹133) भेजेंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.03) लगेगी।',
    ],
    [
      'en',
      'speech',
      'You send one point five U S D C, about one hundred thirty three rupees, to AnantharamanVenkataramanKrishnan. Network fee, zero point zero zero zero zero zero five Sol, about three paise.',
    ],
    [
      'hi',
      'speech',
      'आप AnantharamanVenkataramanKrishnan को एक दशमलव पांच यू एस डी सी, यानी लगभग एक सौ तैंतीस रुपये, भेजेंगे। नेटवर्क फ़ीस शून्य दशमलव शून्य शून्य शून्य शून्य शून्य पांच सोल, यानी लगभग तीन पैसे, लगेगी।',
    ],
  ])('says it in %s, %s mode, exactly', (lang, mode, expected) => {
    expect(describeBalanceDiff(diff, lang, mode)).toBe(expected);
  });
});
