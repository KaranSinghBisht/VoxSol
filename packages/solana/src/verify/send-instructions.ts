import type { Address } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import type { IdentifiedInstruction } from '../check/allowlist';
import { associatedTokenAddress, mintOf } from '../derive';
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from '../programs';
import { passes, refuse, type Checked } from '../refusal';
import type { SendApproval } from './approval';

/** The token accounts a token send must use, derived here from the approval. */
export interface SendAccounts {
  /** The wallet's associated token account for the token; null for SOL. */
  readonly source: Address | null;
  /** The recipient's associated token account for the token; null for SOL. */
  readonly destination: Address | null;
}

/** Derives the source and destination token accounts of a send. */
export async function sendAccountsOf(approval: SendApproval): Promise<SendAccounts> {
  if (approval.token === 'SOL') return { source: null, destination: null };
  const mint = mintOf(approval.token);
  const [source, destination] = await Promise.all([
    associatedTokenAddress(approval.wallet, mint),
    associatedTokenAddress(approval.recipient, mint),
  ]);
  return { source, destination };
}

const TRANSFERS: readonly IdentifiedInstruction['kind'][] = [
  'system.transfer',
  'token.transfer_checked',
  'token_2022.transfer_checked',
];

function view(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

function addressAt(instruction: IdentifiedInstruction, index: number): Address | undefined {
  return instruction.accounts[index]?.address;
}

/** A System transfer of exactly the approved lamports, from the wallet to the contact. */
function checkSolTransfer(
  transfer: IdentifiedInstruction,
  creates: readonly IdentifiedInstruction[],
  approval: SendApproval,
): Checked<null> {
  if (transfer.kind !== 'system.transfer') return refuse('wrong_token');
  if (creates.length > 0) return refuse('unexpected_movement');
  if (addressAt(transfer, 0) !== approval.wallet) return refuse('unexpected_movement');
  if (addressAt(transfer, 1) !== approval.recipient) return refuse('wrong_recipient');
  const lamports = view(transfer.data).getBigUint64(4, true);
  return lamports === approval.amount ? passes(null) : refuse('wrong_amount');
}

/**
 * At most one CreateIdempotent, and only for the recipient's own associated
 * token account, paid by the wallet, under the classic Token program.
 */
function checkCreate(
  creates: readonly IdentifiedInstruction[],
  approval: SendApproval,
  destination: Address,
): Checked<null> {
  if (creates.length > 1) return refuse('unexpected_movement');
  const [create] = creates;
  if (create === undefined) return passes(null);
  const expected = [
    approval.wallet,
    destination,
    approval.recipient,
    mintOf(approval.token),
    SYSTEM_PROGRAM,
    TOKEN_PROGRAM,
  ];
  const actual = create.accounts.map((account) => account.address);
  const same = expected.every((address, index) => actual[index] === address);
  return same ? passes(null) : refuse('wrong_recipient');
}

/**
 * A TransferChecked under the classic Token program (every registry mint
 * lives there) of exactly the approved amount, with the registry's mint and
 * decimals, from the wallet's account to the recipient's derived account.
 */
function checkTokenTransfer(
  transfer: IdentifiedInstruction,
  approval: SendApproval,
  accounts: SendAccounts,
): Checked<null> {
  if (transfer.kind !== 'token.transfer_checked') return refuse('wrong_token');
  const data = view(transfer.data);
  if (addressAt(transfer, 1) !== mintOf(approval.token)) return refuse('wrong_token');
  if (data.getUint8(9) !== TOKENS[approval.token].decimals) return refuse('wrong_token');
  if (addressAt(transfer, 2) !== accounts.destination) return refuse('wrong_recipient');
  if (addressAt(transfer, 0) !== accounts.source) return refuse('unexpected_movement');
  if (addressAt(transfer, 3) !== approval.wallet) return refuse('unexpected_movement');
  return data.getBigUint64(1, true) === approval.amount ? passes(null) : refuse('wrong_amount');
}

/**
 * Binds the send's instructions to the approval before simulating: exactly
 * one transfer (none is `wrong_amount`, two is `unexpected_movement`), of the
 * approved token (`wrong_token`), to the contact or the contact's derived
 * token account (`wrong_recipient`), of exactly the approved amount
 * (`wrong_amount`), and at most one account creation, for that recipient.
 */
export function verifySendInstructions(
  instructions: readonly IdentifiedInstruction[],
  approval: SendApproval,
  accounts: SendAccounts,
): Checked<null> {
  const transfers = instructions.filter((each) => TRANSFERS.includes(each.kind));
  const creates = instructions.filter((each) => each.kind === 'associated_token.create_idempotent');
  const [transfer, ...more] = transfers;
  if (transfer === undefined) return refuse('wrong_amount');
  if (more.length > 0) return refuse('unexpected_movement');
  if (approval.token === 'SOL') return checkSolTransfer(transfer, creates, approval);
  if (accounts.destination === null) return refuse('wrong_token');
  const created = checkCreate(creates, approval, accounts.destination);
  if (!created.ok) return created;
  return checkTokenTransfer(transfer, approval, accounts);
}
