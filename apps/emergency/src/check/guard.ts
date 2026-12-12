import type { Address } from '@solana/kit';
import {
  decodeSignV2,
  findSwigWalletAddress,
  SWIG_PROGRAM_ADDRESS,
  SwigInstruction,
} from '@voxsol/allowance';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  checkInstructions,
  identifyInstruction,
  type ComputeBudget,
} from '@voxsol/solana/check';
import type { DecodedInstruction, DecodedTransaction } from '@voxsol/solana/decode';
import { associatedTokenAddress } from '@voxsol/solana/observe';
import { MAX_PRIORITY_FEE } from '../budget';
import { fail, pass, type Check } from '../codes';
import { HOLDINGS } from '../tokens';

export type ExitOperation = 'stop' | 'home';

/** Stop may only name Compute Budget and Swig. Move home may also create token accounts. */
const STOP_OUTER: ReadonlySet<string> = new Set([COMPUTE_BUDGET_PROGRAM, SWIG_PROGRAM_ADDRESS]);
const HOME_OUTER: ReadonlySet<string> = new Set([
  COMPUTE_BUDGET_PROGRAM,
  ASSOCIATED_TOKEN_PROGRAM,
  SWIG_PROGRAM_ADDRESS,
]);
/** Inside SignV2 the allowance may only transfer a token, close one, or send SOL. */
const INNER: ReadonlySet<string> = new Set([TOKEN_PROGRAM, SYSTEM_PROGRAM]);
const INNER_KINDS: ReadonlySet<string> = new Set([
  'token.transfer_checked',
  'token.close_account',
  'system.transfer',
]);

type SwigKind = 'remove' | 'sign';

function u16(data: Uint8Array, at: number): number {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint16(at, true);
}

function u32(data: Uint8Array, at: number): number {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
}

/** RemoveAuthorityV1, Ed25519 payload, acting as role 0. Anything else is a different instruction. */
function removeAsRoot(instruction: DecodedInstruction): boolean {
  const { data } = instruction;
  if (data.length !== 17) return false;
  return (
    u16(data, 0) === SwigInstruction.RemoveAuthorityV1 && u16(data, 2) === 1 && u32(data, 8) === 0
  );
}

function innerKind(inner: DecodedInstruction): Check<null> {
  if (!INNER.has(inner.programAddress)) return fail('inner_program');
  const kind = identifyInstruction(inner.programAddress, inner.data, inner.accounts);
  if (kind === null || !INNER_KINDS.has(kind)) return fail('instruction_not_allowed');
  return pass(null);
}

function swigKind(instruction: DecodedInstruction, operation: ExitOperation): Check<SwigKind> {
  const decoded = decodeSignV2(instruction);
  if (!decoded.ok) {
    if (decoded.reason !== 'not_sign_v2') return fail('malformed_transaction');
    if (operation === 'stop' && removeAsRoot(instruction)) return pass('remove');
    return fail('instruction_not_allowed');
  }
  for (const inner of decoded.value.inner) {
    const checked = innerKind(inner);
    if (!checked.ok) return checked;
  }
  if (operation !== 'home' || decoded.value.roleId !== 0) return fail('instruction_not_allowed');
  return pass('sign');
}

function outerKind(
  instruction: DecodedInstruction,
  operation: ExitOperation,
): Check<SwigKind | 'other'> {
  if (instruction.programAddress === ASSOCIATED_TOKEN_PROGRAM) {
    const kind = identifyInstruction(
      instruction.programAddress,
      instruction.data,
      instruction.accounts,
    );
    if (kind !== 'associated_token.create_idempotent') return fail('instruction_not_allowed');
    return pass('other');
  }
  if (instruction.programAddress !== SWIG_PROGRAM_ADDRESS) return pass('other');
  return swigKind(instruction, operation);
}

export function guardPrograms(tx: DecodedTransaction, operation: ExitOperation): Check<null> {
  if (tx.lookupTables.length > 0) return fail('lookup_table');
  const allowed = operation === 'stop' ? STOP_OUTER : HOME_OUTER;
  let removes = 0;
  let signs = 0;
  for (const instruction of tx.instructions) {
    if (!allowed.has(instruction.programAddress)) return fail('program_not_allowed');
    const kind = outerKind(instruction, operation);
    if (!kind.ok) return kind;
    if (kind.value === 'remove') removes += 1;
    if (kind.value === 'sign') signs += 1;
  }
  if (operation === 'stop' && removes === 0) return fail('malformed_transaction');
  if (operation === 'home' && signs !== 1) return fail('malformed_transaction');
  return pass(null);
}

/** The connected wallet is the only signer and the fee payer, and it has not signed yet. */
export function guardSigner(tx: DecodedTransaction, session: Address): Check<null> {
  if (tx.feePayer !== session) return fail('fee_payer');
  if (tx.signers.length !== 1) return fail('extra_signer');
  const signer = tx.signers[0];
  if (signer === undefined || signer.address !== session) return fail('extra_signer');
  if (signer.signed) return fail('signature_present');
  return pass(null);
}

/** The compute budget, checked the same way the app checks a send, then the page's fee cap. */
export function guardBudget(tx: DecodedTransaction): Check<ComputeBudget> {
  const instructions = tx.instructions.filter(
    (instruction) => instruction.programAddress === COMPUTE_BUDGET_PROGRAM,
  );
  const checked = checkInstructions({ ...tx, instructions }, 'send');
  if (!checked.ok) return fail(checked.reason);
  if (checked.value.computeBudget.priorityFee > MAX_PRIORITY_FEE) return fail('fee_too_high');
  return pass(checked.value.computeBudget);
}

async function writableAllowlist(session: Address, config: Address): Promise<Set<string>> {
  const wallet = await findSwigWalletAddress(config);
  const owners = [session, wallet];
  const tokens = await Promise.all(
    owners.flatMap((owner) => HOLDINGS.map((token) => associatedTokenAddress(owner, token.mint))),
  );
  return new Set<string>([session, config, wallet, ...tokens]);
}

function writableOf(tx: DecodedTransaction): readonly string[] {
  return [
    ...tx.accounts.filter((account) => account.writable).map((account) => account.address),
    ...tx.signers.filter((signer) => signer.writable).map((signer) => signer.address),
    ...tx.loadedAddresses.writable,
  ];
}

/** A writable account outside the wallet, the config, and the listed token accounts can pay someone. */
export async function guardWritable(
  tx: DecodedTransaction,
  session: Address,
  config: Address,
): Promise<Check<null>> {
  const allowed = await writableAllowlist(session, config);
  if (writableOf(tx).some((address) => !allowed.has(address))) return fail('money_elsewhere');
  return pass(null);
}

/** Destination index for a kind identifyInstruction already named. The shape fixes it. */
const HOME_DESTINATION: Readonly<Record<string, { readonly at: number; readonly code: string }>> = {
  'token.transfer_checked': { at: 2, code: 'transfer_not_home' },
  'system.transfer': { at: 1, code: 'sol_not_home' },
  'token.close_account': { at: 1, code: 'rent_not_home' },
};

function paysHome(
  kind: string,
  accounts: readonly { readonly address: string }[],
  session: Address,
  homeTokens: ReadonlySet<string>,
): Check<null> {
  const rule = HOME_DESTINATION[kind];
  if (rule === undefined) return pass(null);
  const destination = accounts[rule.at]?.address;
  if (destination === undefined) return fail('malformed_transaction');
  const towardWallet =
    kind === 'token.transfer_checked' ? homeTokens.has(destination) : destination === session;
  if (!towardWallet) return fail(rule.code);
  return pass(null);
}

function innerInstructions(tx: DecodedTransaction): readonly DecodedInstruction[] {
  return tx.instructions.flatMap((instruction) => {
    const decoded = decodeSignV2(instruction);
    return decoded.ok ? decoded.value.inner : [];
  });
}

async function sessionTokenAccounts(session: Address): Promise<ReadonlySet<string>> {
  const accounts = await Promise.all(
    HOLDINGS.map((token) => associatedTokenAddress(session, token.mint)),
  );
  return new Set(accounts);
}

/** Money inside SignV2 may move only toward the connected wallet. */
async function guardDirection(tx: DecodedTransaction, session: Address): Promise<Check<null>> {
  const inners = innerInstructions(tx);
  if (inners.length === 0) return pass(null);
  const homeTokens = await sessionTokenAccounts(session);
  for (const inner of inners) {
    const kind = identifyInstruction(inner.programAddress, inner.data, inner.accounts);
    if (kind === null || !INNER_KINDS.has(kind)) continue;
    const paid = paysHome(kind, inner.accounts, session, homeTokens);
    if (!paid.ok) return paid;
  }
  return pass(null);
}

export async function guardTransaction(
  tx: DecodedTransaction,
  session: Address,
  config: Address,
  operation: ExitOperation,
): Promise<Check<ComputeBudget>> {
  const programs = guardPrograms(tx, operation);
  if (!programs.ok) return programs;
  const direction = await guardDirection(tx, session);
  if (!direction.ok) return direction;
  const signer = guardSigner(tx, session);
  if (!signer.ok) return signer;
  const budget = guardBudget(tx);
  if (!budget.ok) return budget;
  const writable = await guardWritable(tx, session, config);
  if (!writable.ok) return writable;
  return budget;
}
