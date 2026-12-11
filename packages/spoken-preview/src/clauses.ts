import { shortAddress } from './guard';
import { PHRASES } from './phrases';
import type { TokenRegistry } from './registry';
import { boundWords, exactAmountText, spokenFigure } from './token-amount';
import type {
  BalanceDiff,
  ContactCounterparty,
  Counterparty,
  IncomingMovement,
  OutgoingMovement,
  ValuedTokenAmount,
  Voice,
} from './types';
import { valuationPhrase } from './valuation';

/**
 * Money that leaves (and fees) rounds up in speech and says "at most" when
 * the figure is not exact. Money that arrives rounds down; its clause
 * already says "at least", because an arriving amount is a guaranteed minimum.
 */
export type Flow = 'leaving' | 'arriving';

/**
 * One token amount and its valuation. On screen it is exact:
 * "1,000.01 SOL (about ₹1,50,00,000)". In speech: "at most one thousand one
 * Sol, about one crore fifty lakh rupees".
 */
export function amountPhrase(
  registry: TokenRegistry,
  amount: ValuedTokenAmount,
  flow: Flow,
  voice: Voice,
): string {
  const value = valuationPhrase(amount.value, voice.lang, voice.mode);
  if (voice.mode === 'text') return `${exactAmountText(registry, amount)} (${value})`;
  const rounding = flow === 'leaving' ? 'up' : 'down';
  const figure = spokenFigure(registry, amount, voice.lang, rounding);
  const bound = figure.exact || flow === 'arriving' ? '' : `${boundWords(rounding, voice.lang)} `;
  const aside = amount.value === null ? '' : PHRASES[voice.lang].aside;
  return `${bound}${figure.words}, ${aside}${value}`;
}

/** "A", "A and B", "A, B and C", with `and` as the last separator. */
export function joinList(items: readonly string[], and: string): string {
  const last = items.at(-1);
  if (last === undefined) throw new RangeError('Cannot join an empty list.');
  if (items.length === 1) return last;
  return `${items.slice(0, -1).join(', ')}${and}${last}`;
}

interface OutgoingGroup {
  readonly counterparty: Counterparty;
  readonly movements: OutgoingMovement[];
}

function sameCounterparty(a: Counterparty, b: Counterparty): boolean {
  if (a.kind === 'contact') {
    return b.kind === 'contact' && a.name === b.name && a.address === b.address;
  }
  return b.kind === 'swap' && a.venue === b.venue;
}

/** Groups what goes out by where it goes, in the order each destination first appears. */
function groupByCounterparty(movements: readonly OutgoingMovement[]): OutgoingGroup[] {
  const groups: OutgoingGroup[] = [];
  for (const movement of movements) {
    const group = groups.find((each) => sameCounterparty(each.counterparty, movement.counterparty));
    if (group === undefined) {
      groups.push({ counterparty: movement.counterparty, movements: [movement] });
    } else {
      group.movements.push(movement);
    }
  }
  return groups;
}

/** A contact on screen is its name and short address; speech says the name only. */
function recipient(counterparty: ContactCounterparty, voice: Voice): string {
  if (voice.mode === 'speech') return counterparty.name;
  return `${counterparty.name} (${shortAddress(counterparty.address)})`;
}

function outgoingClause(registry: TokenRegistry, group: OutgoingGroup, voice: Voice): string {
  const phrases = PHRASES[voice.lang];
  const amounts = group.movements.map((movement) =>
    amountPhrase(registry, movement, 'leaving', voice),
  );
  const list = joinList(amounts, phrases.listAnd[voice.mode]);
  const { counterparty } = group;
  if (counterparty.kind === 'swap') return phrases.swapOn(list, counterparty.venue, voice.mode);
  return phrases.sendTo(list, recipient(counterparty, voice), voice.mode);
}

/**
 * What moves, in one sentence: "You send 1,000.01 SOL (about ₹1,50,00,000)
 * to Mummy (7xKX…gAsU)", "You swap … on Jupiter and receive at least …",
 * or "No tokens leave or arrive".
 */
export function movementSentence(registry: TokenRegistry, diff: BalanceDiff, voice: Voice): string {
  const phrases = PHRASES[voice.lang];
  if (diff.movements.length === 0) return phrases.noTokensMove;
  const outgoing = diff.movements.filter(
    (each): each is OutgoingMovement => each.direction === 'out',
  );
  const incoming = diff.movements.filter(
    (each): each is IncomingMovement => each.direction === 'in',
  );
  const clauses = groupByCounterparty(outgoing).map((group) =>
    outgoingClause(registry, group, voice),
  );
  if (incoming.length > 0) {
    const amounts = incoming.map((movement) => amountPhrase(registry, movement, 'arriving', voice));
    clauses.push(phrases.receive(joinList(amounts, phrases.listAnd[voice.mode]), voice.mode));
  }
  return phrases.you(joinList(clauses, phrases.clauseAnd[voice.mode]));
}

/** The contacts the tokens go to, in order, once per movement. */
function recipients(diff: BalanceDiff): ContactCounterparty[] {
  return diff.movements.flatMap((movement) =>
    movement.direction === 'out' && movement.counterparty.kind === 'contact'
      ? [movement.counterparty]
      : [],
  );
}

/** The short addresses a text preview shows: one per contact the tokens go to. */
export function recipientShortAddresses(diff: BalanceDiff): string[] {
  return recipients(diff).map((contact) => shortAddress(contact.address));
}

/** The names a preview says, in text and in speech: one per contact the tokens go to. */
export function recipientNames(diff: BalanceDiff): string[] {
  return recipients(diff).map((contact) => contact.name);
}
