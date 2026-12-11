import { isSolanaAddress } from '@voxsol/intents/address';
import { U64_MAX } from '@voxsol/intents/base-units';
import {
  contactNameProblem,
  MAX_CONTACT_NAME_LENGTH,
  type ContactNameProblem,
} from '@voxsol/intents/contact-name';
import { holdsAddressLike } from './guard';
import type { TokenRegistry } from './registry';
import {
  CURRENCIES,
  nonNegative,
  type BalanceDiff,
  type TokenAmount,
  type ValuedTokenAmount,
} from './types';

/**
 * Input checks. Errors name the field and never echo names or addresses.
 * A wrong type or a missing field throws a TypeError; a value out of range
 * (negative, zero, unknown) throws a RangeError.
 */

type Fields = Readonly<Record<string, unknown>>;

const LENGTH_RULE = `must be 1 to ${String(MAX_CONTACT_NAME_LENGTH)} characters, without outer spaces.`;

/** How an error states the contact-name rule a name breaks, without repeating the name. */
const NAME_RULES: Readonly<Record<ContactNameProblem, string>> = {
  empty: LENGTH_RULE,
  too_long: LENGTH_RULE,
  hidden_character: 'must not hold control or invisible characters.',
  address: 'must not hold an address.',
  long_number: 'must not hold a phone or account number.',
  mixed_scripts: 'must be written in one script.',
  not_normalized: 'must be NFKC-normalized, without outer spaces, as ContactName gives it.',
};

/** Unlike Array.isArray, this guard keeps the element type unknown instead of widening it to any. */
function isArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function fieldsOf(value: unknown, label: string): Fields {
  if (typeof value !== 'object' || value === null || isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }
  return value as Fields;
}

function required(fields: Fields, key: string, label: string): unknown {
  const value = fields[key];
  if (value === undefined) throw new TypeError(`${label}.${key} is missing.`);
  return value;
}

function assertBaseUnits(
  value: unknown,
  label: string,
  allowZero: boolean,
): asserts value is bigint {
  if (typeof value !== 'bigint') throw new TypeError(`${label} must be a bigint.`);
  if (value < 0n || (value === 0n && !allowZero)) {
    throw new RangeError(`${label} must be ${allowZero ? 'zero or more' : 'more than zero'}.`);
  }
  if (value > U64_MAX) {
    throw new RangeError(`${label} must be at most ${String(U64_MAX)}, the u64 maximum.`);
  }
}

/**
 * Checks a token amount, which names its token by mint alone: the symbol and
 * decimals come from the token registry, so a caller that still passes either
 * gets a TypeError rather than having them silently ignored. Movements need
 * more than zero; a lone formatted amount may be zero.
 */
export function assertTokenAmount(
  value: unknown,
  label: string,
  allowZero: boolean,
  registry: TokenRegistry,
): asserts value is TokenAmount {
  const fields = fieldsOf(value, label);
  if (fields.symbol !== undefined || fields.decimals !== undefined) {
    throw new TypeError(
      `${label} takes a mint, not a symbol or decimals: those come from the token registry.`,
    );
  }
  const mint = required(fields, 'mint', label);
  if (typeof mint !== 'string') throw new TypeError(`${label}.mint must be a string.`);
  if (registry.find(mint) === null) {
    throw new RangeError(`${label}.mint is not a token in the registry.`);
  }
  assertBaseUnits(required(fields, 'baseUnits', label), `${label}.baseUnits`, allowZero);
}

/** A valuation, or null when no price is known. Only a missing one is an error. */
function assertValuation(value: unknown, label: string): void {
  if (value === null) return;
  if (value === undefined) {
    throw new TypeError(`${label} is missing: pass a valuation, or null when no price is known.`);
  }
  const fields = fieldsOf(value, label);
  const amount = required(fields, 'amount', label);
  if (typeof amount !== 'number') throw new TypeError(`${label}.amount must be a number.`);
  nonNegative(amount, `${label}.amount`);
  if (!(CURRENCIES as readonly unknown[]).includes(required(fields, 'currency', label))) {
    throw new RangeError(`${label}.currency must be one of: ${CURRENCIES.join(', ')}.`);
  }
}

function assertValuedTokenAmount(
  registry: TokenRegistry,
  value: unknown,
  label: string,
): asserts value is ValuedTokenAmount {
  assertTokenAmount(value, label, false, registry);
  assertValuation(fieldsOf(value, label).value, `${label}.value`);
}

/**
 * A name read out to the user, checked with the one contact-name rule: any
 * name that rule accepts passes, and any name it refuses is refused here too.
 */
function assertContactName(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string') throw new TypeError(`${label} must be a string.`);
  const problem = contactNameProblem(value);
  if (problem !== null) throw new RangeError(`${label} ${NAME_RULES[problem]}`);
}

/**
 * A swap venue, which code picks: it meets the contact-name rule and, since
 * the output guard exempts only recipients' names, the strict output rule too.
 */
function assertVenue(value: unknown, label: string): void {
  assertContactName(value, label);
  if (holdsAddressLike(value)) throw new RangeError(`${label} must not hold an address.`);
}

function assertCounterparty(value: unknown, label: string): void {
  const fields = fieldsOf(value, label);
  const kind = required(fields, 'kind', label);
  if (kind === 'swap') {
    assertVenue(required(fields, 'venue', label), `${label}.venue`);
    return;
  }
  if (kind !== 'contact') throw new RangeError(`${label}.kind must be "contact" or "swap".`);
  assertContactName(required(fields, 'name', label), `${label}.name`);
  const address = required(fields, 'address', label);
  if (typeof address !== 'string' || !isSolanaAddress(address)) {
    throw new RangeError(`${label}.address must be a Solana address.`);
  }
}

function assertMovement(registry: TokenRegistry, value: unknown, label: string): void {
  assertValuedTokenAmount(registry, value, label);
  const fields = fieldsOf(value, label);
  const direction = required(fields, 'direction', label);
  if (direction === 'out') {
    assertCounterparty(required(fields, 'counterparty', label), `${label}.counterparty`);
  } else if (direction !== 'in') {
    throw new RangeError(`${label}.direction must be "out" or "in".`);
  } else if (fields.counterparty !== undefined) {
    throw new RangeError(`${label}.counterparty is only for tokens going out.`);
  }
}

function assertNetworkFee(value: unknown, label: string): bigint {
  const fields = fieldsOf(value, label);
  const lamports = required(fields, 'lamports', label);
  assertBaseUnits(lamports, `${label}.lamports`, true);
  assertValuation(fields.value, `${label}.value`);
  return lamports;
}

function hasContactRecipient(movements: readonly unknown[]): boolean {
  return movements.some((movement) => {
    const fields = fieldsOf(movement, 'movement');
    return (
      fields.direction === 'out' && fieldsOf(fields.counterparty, 'counterparty').kind === 'contact'
    );
  });
}

/**
 * A deposit opens an account for tokens that move: it needs a movement, more
 * than zero lamports, a registry mint, and a holder. A recipient's account
 * needs a contact the tokens go to, whose name the sentence says.
 */
function assertAccountDeposit(
  registry: TokenRegistry,
  value: unknown,
  movements: readonly unknown[],
): void {
  if (movements.length === 0) throw new RangeError('accountDeposit needs tokens that move.');
  const fields = fieldsOf(value, 'accountDeposit');
  assertBaseUnits(required(fields, 'lamports', 'accountDeposit'), 'accountDeposit.lamports', false);
  assertValuation(fields.value, 'accountDeposit.value');
  const mint = required(fields, 'mint', 'accountDeposit');
  if (typeof mint !== 'string') throw new TypeError('accountDeposit.mint must be a string.');
  if (registry.find(mint) === null) {
    throw new RangeError('accountDeposit.mint is not a token in the registry.');
  }
  const holder = required(fields, 'holder', 'accountDeposit');
  if (holder !== 'recipient' && holder !== 'you') {
    throw new RangeError('accountDeposit.holder must be "recipient" or "you".');
  }
  if (holder === 'recipient' && !hasContactRecipient(movements)) {
    throw new RangeError('accountDeposit for a recipient needs tokens going to a contact.');
  }
}

/**
 * A non-zero fee, or a deposit that opens an account, is read as SOL. A list
 * that left that mint out cannot describe it.
 */
function assertFeeMint(registry: TokenRegistry, lamports: bigint, hasDeposit: boolean): void {
  if ((lamports > 0n || hasDeposit) && registry.find(registry.feeMint) === null) {
    throw new RangeError(
      'The network fee is read as SOL, and that mint is not in the token registry.',
    );
  }
}

/** Throws a TypeError or RangeError on any input a preview could misstate. */
export function assertBalanceDiff(
  registry: TokenRegistry,
  diff: unknown,
): asserts diff is BalanceDiff {
  const fields = fieldsOf(diff, 'diff');
  const movements = required(fields, 'movements', 'diff');
  if (!isArray(movements)) throw new TypeError('diff.movements must be an array.');
  for (const [index, movement] of movements.entries()) {
    assertMovement(registry, movement, `movements[${String(index)}]`);
  }
  const lamports = assertNetworkFee(required(fields, 'networkFee', 'diff'), 'networkFee');
  if (fields.accountDeposit !== undefined) {
    assertAccountDeposit(registry, fields.accountDeposit, movements);
  }
  assertFeeMint(registry, lamports, fields.accountDeposit !== undefined);
  if (fields.routingFee === undefined) return;
  if (movements.length === 0) {
    throw new RangeError('routingFee needs a swap, but no tokens move.');
  }
  assertValuedTokenAmount(registry, fields.routingFee, 'routingFee');
}
