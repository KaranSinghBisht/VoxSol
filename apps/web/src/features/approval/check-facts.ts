import { tokenForMint, type TokenSymbol } from '@voxsol/intents/tokens';
import {
  formatInr,
  formatTokenAmount,
  type BalanceDiff,
  type ContactCounterparty,
  type ValuedTokenAmount,
} from '@voxsol/spoken-preview';

/** One amount as the check draws it: exact in the token, and about how many rupees. */
export interface CheckAmount {
  readonly symbol: TokenSymbol;
  /** The exact amount with its token, as the sentence writes it. */
  readonly exact: string;
  /** An estimate, always drawn after "≈". Null when there is no price: the sentence says so. */
  readonly rupees: string | null;
}

/** What the check draws large: what leaves, and who or what it is for. */
export type CheckFacts =
  | {
      readonly kind: 'send';
      readonly gives: CheckAmount;
      readonly contact: ContactCounterparty;
    }
  | { readonly kind: 'swap'; readonly gives: CheckAmount; readonly gets: CheckAmount };

function amountOf(movement: ValuedTokenAmount): CheckAmount | null {
  const symbol = tokenForMint(movement.mint);
  if (symbol === null) return null;
  const { mint, baseUnits, value } = movement;
  return {
    symbol,
    exact: formatTokenAmount({ mint, baseUnits }),
    rupees: value === null ? null : `≈ ${formatInr(value.amount)}`,
  };
}

/**
 * The large figures of a check, from the same simulation as its sentence.
 * Only the two plain shapes are drawn: one token to one contact, or one
 * token for another. Anything else is null, and the sentence stays large.
 */
export function checkFacts(diff: BalanceDiff): CheckFacts | null {
  const [out, ...moreOut] = diff.movements.filter((each) => each.direction === 'out');
  const [into, ...moreIn] = diff.movements.filter((each) => each.direction === 'in');
  if (out === undefined || moreOut.length > 0 || moreIn.length > 0) return null;
  const gives = amountOf(out);
  if (gives === null) return null;
  if (out.counterparty.kind === 'contact') {
    return into === undefined ? { kind: 'send', gives, contact: out.counterparty } : null;
  }
  const gets = into === undefined ? null : amountOf(into);
  return gets === null ? null : { kind: 'swap', gives, gets };
}

/** The same things as a check's list of details words them. */
export interface CheckRows {
  readonly gives: string;
  readonly gets?: string;
  readonly contact?: { readonly name: string; readonly address: string };
}

/**
 * Which rows of the list the check draws in the very same words. Only these
 * may leave the screen: where the figures differ, or nothing is drawn, the
 * person has to see the row, because it is what they approve.
 */
export function drawnRows(
  facts: CheckFacts | null,
  rows: CheckRows,
): Readonly<Record<keyof CheckRows, boolean>> {
  const { contact } = rows;
  return {
    gives: facts?.gives.exact === rows.gives,
    gets: facts?.kind === 'swap' && facts.gets.exact === rows.gets,
    contact:
      facts?.kind === 'send' &&
      facts.contact.name === contact?.name &&
      facts.contact.address === contact.address,
  };
}

/** The first letter of a name, whole: a Hindi letter keeps its vowel sign. */
export function initialOf(name: string): string {
  const [first] = new Intl.Segmenter().segment(name.trim());
  return first === undefined ? '' : first.segment.toUpperCase();
}
