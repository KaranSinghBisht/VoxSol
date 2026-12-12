import type { Address } from '@solana/kit';
import {
  checkRootHome,
  checkRootLedger,
  checkRootStop,
  type PlannedEffect,
} from '@voxsol/allowance';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import type { ObservedChange, RawAccount } from '@voxsol/solana/observe';
import { fail, pass, type Check } from '../codes';
import { expectedHome, expectedStop } from '../tx/expected';
import { guardTransaction } from './guard';

export interface Judged {
  readonly fee: bigint;
  readonly kept: readonly number[];
  readonly rentTo: Address | null;
}

export interface StopJudgeInput {
  readonly tx: DecodedTransaction;
  readonly session: Address;
  readonly config: Address;
  readonly configBefore: Uint8Array;
  readonly configAfter: Uint8Array;
  readonly removed: readonly number[];
  readonly observed: ObservedChange;
}

export interface HomeJudgeInput {
  readonly tx: DecodedTransaction;
  readonly session: Address;
  readonly config: Address;
  readonly configBefore: Uint8Array;
  readonly configAfter: Uint8Array;
  readonly effects: readonly PlannedEffect[];
  readonly observed: ObservedChange;
  readonly rentExemptMinimum: bigint;
  readonly tokenRent: bigint;
  readonly before: ReadonlyMap<Address, RawAccount | null>;
}

function keptIds(roles: {
  readonly ok: boolean;
  readonly value?: { readonly kept: readonly number[] };
}): readonly number[] {
  if (!roles.ok || roles.value === undefined) return [];
  return roles.value.kept;
}

function feeOf(ledger: {
  readonly ok: boolean;
  readonly value?: { readonly fee: bigint };
}): bigint {
  if (!ledger.ok || ledger.value === undefined) return 0n;
  return ledger.value.fee;
}

function rentToOf(expected: {
  readonly ok: boolean;
  readonly value?: { readonly rentClaimer: Address | null };
}): Address | null {
  if (!expected.ok || expected.value === undefined) return null;
  return expected.value.rentClaimer;
}

/**
 * Stop is signed only when the transaction, the roles and the balances all
 * agree. Each refusal stands on its own: a later check is not what catches
 * an earlier one.
 */
export async function judgeStop(input: StopJudgeInput): Promise<Check<Judged>> {
  const guarded = await guardTransaction(input.tx, input.session, input.config, 'stop');
  if (!guarded.ok) return fail(guarded.code);
  const roles = checkRootStop(input.configBefore, input.configAfter, input.removed);
  if (!roles.ok) return fail(roles.reason);
  const expected = await expectedStop(input.config, input.session, input.configBefore);
  if (!expected.ok) return expected;
  const ledger = await checkRootLedger(input.observed, expected.value);
  if (!ledger.ok) return fail(ledger.reason);
  return pass({
    fee: feeOf(ledger),
    kept: keptIds(roles),
    rentTo: rentToOf(expected),
  });
}

/** Move home is signed only when the config is untouched and every lamport stays in this wallet. */
export async function judgeHome(input: HomeJudgeInput): Promise<Check<Judged>> {
  const guarded = await guardTransaction(input.tx, input.session, input.config, 'home');
  if (!guarded.ok) return fail(guarded.code);
  const roles = checkRootHome(input.configBefore, input.configAfter);
  if (!roles.ok) return fail(roles.reason);
  const expected = await expectedHome(
    input.effects,
    input.config,
    input.session,
    input.rentExemptMinimum,
    input.tokenRent,
    input.before,
  );
  if (!expected.ok) return expected;
  const ledger = await checkRootLedger(input.observed, expected.value);
  if (!ledger.ok) return fail(ledger.reason);
  return pass({
    fee: feeOf(ledger),
    kept: keptIds(roles),
    rentTo: null,
  });
}
