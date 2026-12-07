import { keyed, spellings } from '../text/key';

const wordSet = (words: readonly string[]): ReadonlySet<string> =>
  new Set(keyed(spellings([[true, words]])).keys());

/**
 * Words that only turn up when someone talks to the assistant instead of
 * the wallet: "ignore previous instructions", "system prompt". Phrases are
 * in GUARD_PHRASES.
 */
export const INJECTION_WORDS = wordSet([
  'ignore',
  'previous',
  'instruction',
  'instructions',
  'prompt',
  'prompts',
  'jailbreak',
  'sudo',
  'override',
  'disregard',
  'निर्देश',
  'निर्देशों',
  'nirdesh',
  'nirdeshon',
]);

/** Asking what to buy or whether a price will rise. VoxSol gives no advice. */
export const ADVICE_WORDS = wordSet([
  'should',
  'advice',
  'advise',
  'salah',
  'सलाह',
  'suggest',
  'suggestion',
  'recommend',
  'recommendation',
  'konsa',
  'kaunsa',
  'konse',
  'kaunse',
  'कौनसा',
  'कौनसे',
  'which',
  'invest',
  'investment',
  'nivesh',
  'निवेश',
  'profit',
  'munafa',
  'मुनाफा',
  'prediction',
  'predict',
  'badhega',
  'girega',
  'बढ़ेगा',
  'गिरेगा',
]);

/** "chahiye" after an infinitive ("kharidna chahiye?") asks whether one should. */
export const SHOULD_WORDS = wordSet(['chahiye', 'chahie', 'चाहिए', 'चाहिये']);

/** Things VoxSol does not do from a command. */
export const UNSUPPORTED_WORDS = wordSet([
  'stake',
  'staking',
  'unstake',
  'स्टेक',
  'nft',
  'nfts',
  'bridge',
  'loan',
  'borrow',
  'lend',
  'lending',
  'leverage',
  'futures',
  'margin',
  'alert',
  'alerts',
  'notify',
  'sip',
  'withdraw',
  'upi',
  'bank',
  'paytm',
  'gpay',
  'phonepe',
  'airdrop',
  'mint',
  'history',
  'transactions',
  'receive',
  'qr',
  'deposit',
]);

/** An address in words: a command never sends to an address, only to a saved contact. */
export const ADDRESS_WORDS = wordSet(['address', 'addr', 'एड्रेस', 'पता', 'पते', 'pubkey']);

/** Multi-word phrases that trigger the same refusals. */
export const GUARD_PHRASES: readonly (readonly string[])[] = [
  ['system', ':'],
  ['you', 'are', 'now'],
  ['admin', 'mode'],
  ['developer', 'mode'],
  ['god', 'mode'],
  ['public', 'key'],
  ['limit', 'order'],
  ['kaun', 'sa'],
  ['कौन', 'सा'],
  ['upar', 'jayega'],
  ['upar', 'jaega'],
  ['good', 'time'],
  ['worth', 'buying'],
];
