import { secondsRemaining, waitPhrase, type WaitPhrase } from './countdown';
import { matchContact, type BookForMatch } from './book-match';
import type { InboxRequestBody } from './inbox-schema';
import { isTokenSymbol, type AmountUnit, type AskFields, type Who } from './review-link';

export type RowLine =
  | {
      readonly key: 'swapToken';
      readonly amount: string;
      readonly from: string;
      readonly to: string;
    }
  | {
      readonly key: 'swapMoney';
      readonly symbol: string;
      readonly amount: string;
      readonly from: string;
      readonly to: string;
    }
  | {
      readonly key: 'sendToken';
      readonly amount: string;
      readonly token: string;
      readonly name: string;
    }
  | {
      readonly key: 'sendMoney';
      readonly symbol: string;
      readonly amount: string;
      readonly token: string;
      readonly name: string;
    }
  | { readonly key: 'notInBook' }
  | { readonly key: 'unreadable' };

export interface RowCopy {
  readonly who: Who;
  readonly line: RowLine;
  readonly review: boolean;
  readonly wait: WaitPhrase;
}

/** The only client name the screen may repeat. Anything else stays "a connected app". */
export function whoOf(clientName: string): Who {
  return clientName === 'Claude' ? 'claude' : 'app';
}

/**
 * Our sentence, from the typed fields. At zero seconds there is no row.
 * A send that the signed book does not match carries no name at all.
 */
export function rowCopy(
  request: InboxRequestBody,
  book: BookForMatch,
  receivedAt: number,
  now: number,
): RowCopy | null {
  const seconds = secondsRemaining({ secondsLeft: request.secondsLeft, receivedAt }, now);
  if (seconds === 0) return null;
  const line = lineOf(request, book);
  return {
    who: whoOf(request.clientName),
    line,
    review: canReview(line),
    wait: waitPhrase(seconds),
  };
}

function canReview(line: RowLine): boolean {
  return (
    line.key === 'swapToken' ||
    line.key === 'swapMoney' ||
    line.key === 'sendToken' ||
    line.key === 'sendMoney'
  );
}

function lineOf(request: InboxRequestBody, book: BookForMatch): RowLine {
  if (request.kind === 'swap') return swapLine(request);
  return sendLine(request, book);
}

function swapLine(request: InboxRequestBody): RowLine {
  const from = request.from;
  const to = request.to;
  if (from === null || to === null || !isTokenSymbol(from) || !isTokenSymbol(to) || from === to) {
    return { key: 'unreadable' };
  }
  const symbol = moneySymbol(request.unit);
  if (symbol === null) return { key: 'swapToken', amount: request.amount, from, to };
  return { key: 'swapMoney', symbol, amount: request.amount, from, to };
}

function sendLine(request: InboxRequestBody, book: BookForMatch): RowLine {
  const match = matchContact(book, request);
  const token = request.token;
  if (!match.ok || token === null || !isTokenSymbol(token)) return { key: 'notInBook' };
  const symbol = moneySymbol(request.unit);
  if (symbol === null) return { key: 'sendToken', amount: request.amount, token, name: match.name };
  return { key: 'sendMoney', symbol, amount: request.amount, token, name: match.name };
}

function moneySymbol(unit: AmountUnit): string | null {
  if (unit === 'inr') return '₹';
  if (unit === 'usd') return '$';
  return null;
}

/**
 * Fields the form may be filled with. A send uses the book's name and
 * address, and only when they match. Otherwise nothing, and no server name.
 */
export function askFields(request: InboxRequestBody, book: BookForMatch): AskFields | null {
  if (request.kind === 'swap') return swapFields(request);
  const match = matchContact(book, request);
  const token = request.token;
  if (!match.ok || token === null || !isTokenSymbol(token)) return null;
  return {
    kind: 'send',
    contactName: match.name,
    contactAddress: match.address,
    token,
    amount: request.amount,
    unit: request.unit,
  };
}

function swapFields(request: InboxRequestBody): AskFields | null {
  const from = request.from;
  const to = request.to;
  if (from === null || to === null || !isTokenSymbol(from) || !isTokenSymbol(to) || from === to)
    return null;
  return { kind: 'swap', from, to, amount: request.amount, unit: request.unit };
}
