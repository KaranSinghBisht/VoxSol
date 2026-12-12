import {
  ALLOWANCE_REFUSALS,
  PRESET_DIFFERENCES,
  ROOT_REFUSALS,
  type AllowanceRefusal,
  type PresetDifferenceCode,
  type RootRefusal,
} from '@voxsol/allowance';
import { LAMPORTS_PER_SIGNATURE } from '@voxsol/solana/observe';

/**
 * What an exit asks for: 200,000 units at 50,000 micro-lamports, so the
 * priority fee is 10,000 lamports. The biggest exit there is used 89,000.
 */
export const PASSKEY_COMPUTE = { unitLimit: 200_000, unitPrice: 50_000n } as const;

/** The most priority fee an exit may set. A lower fee is allowed. A higher one is refused before simulation. */
export const PASSKEY_PRIORITY_FEE = 10_000n;

/** One signature, plus the priority cap. A wallet below this cannot land an exit. */
export const EXIT_NETWORK_FEE = LAMPORTS_PER_SIGNATURE + PASSKEY_PRIORITY_FEE;

export const EXIT_OPERATIONS = ['stop', 'move_home', 'stop_and_home'] as const;
export type ExitOperation = (typeof EXIT_OPERATIONS)[number];

/** A pay or a trade waits on the journal. An exit does not. */
export const LATER_OPERATIONS = ['pay', 'trade', 'setup'] as const;

/** The device key sends its fee float home. A failed journal blocks it, so the key is kept. */
export const SWEEP_OPERATIONS = ['sweep'] as const;

export type AllowanceOperation =
  ExitOperation | (typeof LATER_OPERATIONS)[number] | (typeof SWEEP_OPERATIONS)[number];

export function operationIsExit(operation: AllowanceOperation): boolean {
  return (EXIT_OPERATIONS as readonly string[]).includes(operation);
}

/** An exit is sent even when the journal cannot record it. Anything else is not. */
export function journalFailureBlocks(operation: AllowanceOperation): boolean {
  return !operationIsExit(operation);
}

const GATE_EXTRA = [
  'nothing_to_do',
  'invalid_input',
  'too_large',
  'too_many_accounts',
  'chain_unavailable',
  'malformed_transaction',
  'extra_signer',
  'signature_present',
  'program_not_allowed',
  'inner_program',
  'compute_budget_invalid',
  'simulation_failed',
  'simulation_unavailable',
  'observation_incomplete',
  'state_changed',
  'fee_mismatch',
  'lookup_table_mismatch',
  'config_missing',
  'wallet_mismatch',
  'pin_mismatch',
  'journal_failed',
  'unresolved_journal',
  'corrupt',
  'busy',
  'locks_unavailable',
  'step_not_landed',
  'sol_reserve',
  'no_allowance',
  'not_this_browser',
  'not_a_contact',
  'token_not_covered',
  'over_today',
  'over_all',
  'more_than_held',
  'payee_no_account',
  'fee_low',
  'unfinished',
  'payee_owner',
  'payee_mint',
  'payee_program',
  'payee_changed',
  'rate_bound',
  'oracle_needed',
  'prices_disagree',
  'device_unavailable',
  'sweep_destination',
  'sweep_instruction',
  'sweep_writable',
  'sweep_remainder',
  'sweep_overdraw',
  'sweep_gain',
] as const;

export type GateCode =
  (typeof GATE_EXTRA)[number] | RootRefusal | PresetDifferenceCode | AllowanceRefusal;

const KNOWN: ReadonlySet<string> = new Set<string>([
  ...GATE_EXTRA,
  ...ROOT_REFUSALS,
  ...PRESET_DIFFERENCES,
  ...ALLOWANCE_REFUSALS,
]);

/** A reason this gate will say out loud. Anything else becomes a fixed code, so a library string cannot leak. */
export function gateCode(reason: string): GateCode {
  if (KNOWN.has(reason)) return reason as GateCode;
  return 'simulation_unavailable';
}

/**
 * Tried once more, from a fresh read. A balance can move between the read
 * and the simulation, and a simulation that fails or cannot be read can be
 * that same race. A bad fee or a bad signer is not.
 */
export const TRANSIENT_CODES: ReadonlySet<GateCode> = new Set([
  'state_changed',
  'fee_mismatch',
  'wrong_amount',
  'unexpected_lamports',
  'unexpected_tokens',
  'simulation_failed',
  'simulation_unavailable',
]);

/*
 * A transaction lands within 150 blocks of its blockhash or never, and a
 * block takes about 218 ms (11 Dec 2026): 32 seconds. So a permit is taken
 * after the passkey, not before, and these three count from its minting.
 */

/** From then on a screen makes a new permit instead of signing this one (`summary.staleAtMs`). */
export const FRESH_PERMIT_MS = 8_000;
/** A permit older than this is never signed, whatever the screen thinks. */
export const SIGN_PERMIT_WITHIN_MS = 15_000;
/** A signature older than this is never sent: it is all but dead, and asking again at once is kinder. */
export const SEND_WITHIN_MS = 28_000;

/** Nothing waits longer than this for IndexedDB, which in some browsers never answers. */
export const JOURNAL_WAIT_MS = 2_000;

/**
 * How long the claim call may take when a pay or a trade has an ask.
 * The journal may use JOURNAL_WAIT_MS and this call may use this long, and
 * both have to finish inside SEND_WITHIN_MS. The bytes die about 32 seconds
 * after the blockhash (150 blocks at about 218 ms). Ten seconds, the usual
 * API deadline, plus the 15 seconds allowed for signing, would use almost
 * the whole 28 seconds, so a slow claim would either refuse a real tap or
 * send bytes that can no longer land. Four seconds covers one same-origin
 * POST and a token refresh. A slower claim is lost: the row stays and
 * nothing is sent. The server may still have stored it, and then the ask
 * stays claimed by a signature that never went out until the server
 * releases it ten minutes on, which is the ask's whole life. The server's
 * Pyth read is held to CLAIM_PYTH_DEADLINE_MS so the route answers in time.
 */
export const CLAIM_DEADLINE_MS = 4_000;
