import type { Language, PreviewMode } from './types';

/** Every word the balance-diff sentences use, per language. Sentences end without punctuation. */
export interface Phrases {
  /** Before an approximate rupee value. */
  readonly about: string;
  /** In speech, introduces the rupee value that follows a token amount. */
  readonly aside: string;
  readonly priceUnavailable: string;
  readonly lessThanPaisa: Readonly<Record<PreviewMode, string>>;
  readonly and: string;
  readonly fullStop: string;
  readonly nothingMoves: string;
  readonly noFee: string;
  send(list: string, mode: PreviewMode): string;
  receive(list: string, mode: PreviewMode): string;
  receiveOnly(list: string, mode: PreviewMode): string;
  sendAndReceive(send: string, receive: string, mode: PreviewMode): string;
  networkFee(inr: string): string;
  routingFee(flow: string, mode: PreviewMode): string;
}

/** In Hindi speech the rupee aside sits before the verb, so a comma closes it. */
const pause = (mode: PreviewMode): string => (mode === 'speech' ? ',' : '');

const ENGLISH: Phrases = {
  about: 'about',
  aside: '',
  priceUnavailable: 'price unavailable',
  lessThanPaisa: { text: 'less than ₹0.01', speech: 'less than one paisa' },
  and: 'and',
  fullStop: '.',
  nothingMoves: 'Nothing leaves or arrives in your wallet',
  noFee: 'No network fee',
  send: (list) => `You send ${list}`,
  receive: (list) => `receive at least ${list}`,
  receiveOnly: (list) => `You receive at least ${list}`,
  sendAndReceive: (send, receive, mode) =>
    mode === 'speech' ? `${send}, and ${receive}` : `${send} and ${receive}`,
  networkFee: (inr) => `Network fee ${inr}`,
  routingFee: (flow) => `Routing fee ${flow}`,
};

const HINDI: Phrases = {
  about: 'लगभग',
  aside: 'यानी ',
  priceUnavailable: 'कीमत उपलब्ध नहीं',
  lessThanPaisa: { text: '₹0.01 से कम', speech: 'एक पैसे से कम' },
  and: 'और',
  fullStop: '।',
  nothingMoves: 'आपके वॉलेट में न कुछ आएगा, न कुछ जाएगा',
  noFee: 'कोई नेटवर्क फ़ीस नहीं लगेगी',
  send: (list, mode) => `आप ${list}${pause(mode)} भेजेंगे`,
  receive: (list, mode) => `कम से कम ${list}${pause(mode)} पाएंगे`,
  receiveOnly: (list, mode) => `आप कम से कम ${list}${pause(mode)} पाएंगे`,
  sendAndReceive: (send, receive) => `${send} और ${receive}`,
  networkFee: (inr) => `नेटवर्क फ़ीस ${inr} लगेगी`,
  routingFee: (flow, mode) => `रूटिंग फ़ीस ${flow}${pause(mode)} लगेगी`,
};

export const PHRASES: Readonly<Record<Language, Phrases>> = { en: ENGLISH, hi: HINDI };
