import type { Language, PreviewMode } from './types';

/** Every word the balance-diff sentences use, per language. Sentences end without punctuation. */
export interface Phrases {
  /** Before an approximate valuation. */
  readonly about: string;
  /** In speech, introduces the valuation that follows a token amount. */
  readonly aside: string;
  readonly priceUnavailable: string;
  readonly lessThanPaisa: Readonly<Record<PreviewMode, string>>;
  /** Speech only: before a figure rounded up from the exact amount that leaves. */
  readonly atMost: string;
  /** Speech only: before a figure rounded down from the exact amount that arrives. */
  readonly atLeast: string;
  /** Before the last token amount in a list: "A and B", "A, B and C". */
  readonly listAnd: Readonly<Record<PreviewMode, string>>;
  /** Before the last clause of a sentence. */
  readonly clauseAnd: Readonly<Record<PreviewMode, string>>;
  readonly fullStop: string;
  readonly noTokensMove: string;
  readonly noFee: string;
  you(clauses: string): string;
  sendTo(list: string, recipient: string, mode: PreviewMode): string;
  swapOn(list: string, venue: string, mode: PreviewMode): string;
  receive(list: string, mode: PreviewMode): string;
  networkFee(fee: string, mode: PreviewMode): string;
  feeOnly(fee: string, mode: PreviewMode): string;
  routingFee(fee: string, mode: PreviewMode): string;
  /** `name` is the contact whose account opens, or null for the user's own. */
  accountDeposit(deposit: string, token: string, name: string | null, mode: PreviewMode): string;
}

/** In speech a comma closes the valuation aside before the words that follow it. */
const pause = (mode: PreviewMode): string => (mode === 'speech' ? ',' : '');

/** After a fee's label: a colon on screen, a short pause in speech. */
const colon = (mode: PreviewMode): string => (mode === 'speech' ? ',' : ':');

const ENGLISH: Phrases = {
  about: 'about',
  aside: '',
  priceUnavailable: 'price unavailable',
  lessThanPaisa: { text: 'less than ₹0.01', speech: 'less than one paisa' },
  atMost: 'at most',
  atLeast: 'at least',
  listAnd: { text: ' and ', speech: ', and ' },
  clauseAnd: { text: ' and ', speech: ', and ' },
  fullStop: '.',
  noTokensMove: 'No tokens leave or arrive',
  noFee: 'No network fee',
  you: (clauses) => `You ${clauses}`,
  sendTo: (list, recipient, mode) => `send ${list}${pause(mode)} to ${recipient}`,
  swapOn: (list, venue, mode) => `swap ${list}${pause(mode)} on ${venue}`,
  receive: (list) => `receive at least ${list}`,
  networkFee: (fee, mode) => `Network fee${colon(mode)} ${fee}`,
  feeOnly: (fee, mode) => `You pay only the network fee${colon(mode)} ${fee}`,
  routingFee: (fee, mode) => `Routing fee${colon(mode)} ${fee}`,
  // One comma before "which" serves the screen and speech alike.
  accountDeposit: (deposit, token, name) =>
    name === null
      ? `Opening your ${token} account costs ${deposit}, which stays in that account`
      : `Opening ${name}'s ${token} account costs ${deposit}, which stays in ${name}'s account`,
};

const HINDI: Phrases = {
  about: 'लगभग',
  aside: 'यानी ',
  priceUnavailable: 'कीमत उपलब्ध नहीं',
  lessThanPaisa: { text: '₹0.01 से कम', speech: 'एक पैसे से कम' },
  atMost: 'ज़्यादा से ज़्यादा',
  atLeast: 'कम से कम',
  listAnd: { text: ' और ', speech: ', और ' },
  clauseAnd: { text: ' और ', speech: ' और ' },
  fullStop: '।',
  noTokensMove: 'न कोई टोकन जाएगा, न आएगा',
  noFee: 'कोई नेटवर्क फ़ीस नहीं लगेगी',
  you: (clauses) => `आप ${clauses}`,
  sendTo: (list, recipient, mode) => `${recipient} को ${list}${pause(mode)} भेजेंगे`,
  swapOn: (list, venue, mode) => `${venue} पर ${list}${pause(mode)} स्वैप करेंगे`,
  receive: (list, mode) => `कम से कम ${list}${pause(mode)} पाएंगे`,
  networkFee: (fee, mode) => `नेटवर्क फ़ीस ${fee}${pause(mode)} लगेगी`,
  feeOnly: (fee, mode) => `आप सिर्फ़ नेटवर्क फ़ीस देंगे${colon(mode)} ${fee}`,
  routingFee: (fee, mode) => `रूटिंग फ़ीस ${fee}${pause(mode)} लगेगी`,
  accountDeposit: (deposit, token, name, mode) =>
    name === null
      ? `आपका ${token} खाता खोलने में ${deposit}${pause(mode)} लगेंगे, जो आपके उसी खाते में रहेंगे`
      : `${name} का ${token} खाता खोलने में ${deposit}${pause(mode)} लगेंगे, जो ${name} के खाते में ही रहेंगे`,
};

export const PHRASES: Readonly<Record<Language, Phrases>> = { en: ENGLISH, hi: HINDI };
