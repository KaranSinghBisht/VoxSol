import { containsHiddenAddress, isSolanaAddress } from '@voxsol/intents/address';
import { isTokenDecimals, MAX_TOKEN_DECIMALS, U64_MAX } from '@voxsol/intents/base-units';
import { holdsAddressLike } from './guard';
import { assertTicker } from './tickers';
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

/** Control and format characters, the same rule as ContactName in @voxsol/intents. */
const HIDDEN_CHARACTER = /[\p{Cc}\p{Cf}]/u;

/** The longest contact name the intents accept. */
const MAX_NAME_LENGTH = 64;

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

function assertBaseUnits(value: unknown, label: string, allowZero: boolean): void {
  if (typeof value !== 'bigint') throw new TypeError(`${label} must be a bigint.`);
  if (value < 0n || (value === 0n && !allowZero)) {
    throw new RangeError(`${label} must be ${allowZero ? 'zero or more' : 'more than zero'}.`);
  }
  if (value > U64_MAX) {
    throw new RangeError(`${label} must be at most ${String(U64_MAX)}, the u64 maximum.`);
  }
}

/** Checks a token amount. Movements need more than zero; a lone formatted amount may be zero. */
export function assertTokenAmount(
  value: unknown,
  label: string,
  allowZero: boolean,
): asserts value is TokenAmount {
  const fields = fieldsOf(value, label);
  const symbol = required(fields, 'symbol', label);
  if (typeof symbol !== 'string') throw new TypeError(`${label}.symbol must be a string.`);
  assertTicker(symbol);
  assertBaseUnits(required(fields, 'baseUnits', label), `${label}.baseUnits`, allowZero);
  if (!isTokenDecimals(required(fields, 'decimals', label))) {
    const limit = String(MAX_TOKEN_DECIMALS);
    throw new RangeError(`${label}.decimals must be a whole number from 0 to ${limit}.`);
  }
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
  value: unknown,
  label: string,
): asserts value is ValuedTokenAmount {
  assertTokenAmount(value, label, false);
  assertValuation(fieldsOf(value, label).value, `${label}.value`);
}

/** A name read out to the user: trimmed, short, and free of hidden characters and addresses. */
function assertPlainName(value: unknown, label: string): void {
  if (typeof value !== 'string') throw new TypeError(`${label} must be a string.`);
  if (value === '' || value !== value.trim() || value.length > MAX_NAME_LENGTH) {
    const limit = String(MAX_NAME_LENGTH);
    throw new RangeError(`${label} must be 1 to ${limit} characters, without outer spaces.`);
  }
  if (HIDDEN_CHARACTER.test(value)) {
    throw new RangeError(`${label} must not hold control or invisible characters.`);
  }
  if (containsHiddenAddress(value) || holdsAddressLike(value)) {
    throw new RangeError(`${label} must not hold an address.`);
  }
}

function assertCounterparty(value: unknown, label: string): void {
  const fields = fieldsOf(value, label);
  const kind = required(fields, 'kind', label);
  if (kind === 'swap') {
    assertPlainName(required(fields, 'venue', label), `${label}.venue`);
    return;
  }
  if (kind !== 'contact') throw new RangeError(`${label}.kind must be "contact" or "swap".`);
  assertPlainName(required(fields, 'name', label), `${label}.name`);
  const address = required(fields, 'address', label);
  if (typeof address !== 'string' || !isSolanaAddress(address)) {
    throw new RangeError(`${label}.address must be a Solana address.`);
  }
}

function assertMovement(value: unknown, label: string): void {
  assertValuedTokenAmount(value, label);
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

function assertNetworkFee(value: unknown, label: string): void {
  const fields = fieldsOf(value, label);
  assertBaseUnits(required(fields, 'lamports', label), `${label}.lamports`, true);
  assertValuation(fields.value, `${label}.value`);
}

/** Throws a TypeError or RangeError on any input a preview could misstate. */
export function assertBalanceDiff(diff: unknown): asserts diff is BalanceDiff {
  const fields = fieldsOf(diff, 'diff');
  const movements = required(fields, 'movements', 'diff');
  if (!isArray(movements)) throw new TypeError('diff.movements must be an array.');
  for (const [index, movement] of movements.entries()) {
    assertMovement(movement, `movements[${String(index)}]`);
  }
  assertNetworkFee(required(fields, 'networkFee', 'diff'), 'networkFee');
  if (fields.routingFee === undefined) return;
  if (movements.length === 0) {
    throw new RangeError('routingFee needs a swap, but no tokens move.');
  }
  assertValuedTokenAmount(fields.routingFee, 'routingFee');
}
