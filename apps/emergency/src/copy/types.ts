import type { NamedAmount, NamedPay, RoleFact, StuckFact } from '../facts';

export type Operation = 'stop' | 'home';
export type Settled = 'final' | 'failed' | 'expired';

export interface StopWords {
  readonly removed: readonly number[];
  readonly kept: readonly number[];
  readonly moreRemain: boolean;
  readonly feeSol: string;
}

export interface HomeWords {
  readonly feeSol: string;
  readonly tokens: readonly NamedAmount[];
  readonly sol: string | null;
  /** All the SOL in the wrapped SOL account, its rent included. It arrives as plain SOL. */
  readonly wrappedSol: string | null;
  readonly opens: readonly NamedAmount[];
  readonly stays: readonly string[];
  readonly claimerBlocked: boolean;
}

export interface Copy {
  readonly title: string;
  readonly intro: string;
  readonly nodeLabel: string;
  readonly nodeHint: string;
  readonly connect: string;
  readonly find: string;
  readonly stop: string;
  readonly home: string;
  readonly sign: string;
  readonly lookAgain: string;
  readonly language: string;
  readonly checking: string;
  readonly signing: string;
  none(node: string): string;
  solo(origin: string): string;
  readonly framed: string;
  readonly holdingsUnknown: string;
  readonly unexpectedAccount: string;
  readonly pickWallet: string;
  readonly noWallet: string;
  readonly pickAccount: string;
  connected(name: string, address: string): string;
  nodeUsing(origin: string): string;
  roleLine(role: RoleFact): string;
  holdingLine(kind: 'sol' | 'token' | 'wrapped', amount: NamedAmount, rent: string): string;
  stuckLine(stuck: StuckFact): string;
  unreadable(count: number): string;
  stopWords(words: StopWords): string;
  homeWords(words: HomeWords): string;
  refusal(code: string): string;
  following(operation: Operation, signature: string): string;
  settled(operation: Operation, verdict: Settled, signature: string, node: string): string;
  maybeSent(signature: string): string;
  finalAlone(origin: string, signature: string): string;
  contactLine(contact: NamedPay): string;
}
