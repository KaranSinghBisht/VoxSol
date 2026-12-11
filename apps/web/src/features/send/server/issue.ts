import 'server-only';
import type { Address } from '@solana/kit';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { ObservedChange, RawAccount } from '@voxsol/solana/observe';
import { buildSolTransfer, buildTokenTransfer, type BuiltSend } from '@voxsol/solana/send';
import { checkTransaction, type RefusalReason, type SendApproval } from '@voxsol/solana/verify';
import type { ServerLog } from '@/observability/server-log';
import { MAX_RECIPIENT_ACCOUNT_DEPOSIT } from '../ceilings';
import type { SendErrorBody, SendFactsJson } from '../contract';
import type { IssuedTransaction, ServerChain } from './deps';
import { fromChain } from './result';

/** What a send's transaction is built from. */
export interface SendSpec {
  readonly wallet: Address;
  readonly recipient: Address;
  readonly token: TokenSymbol;
  readonly amount: bigint;
  readonly computeUnitPrice: bigint;
}

export type Issue<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly body: SendErrorBody };

export interface BuiltTransaction {
  readonly built: BuiltSend;
  readonly lastValidBlockHeight: bigint;
}

const RECIPIENT_REFUSALS: ReadonlySet<RefusalReason> = new Set([
  'recipient_is_sender',
  'recipient_is_program',
  'recipient_is_token_account',
  'recipient_not_wallet',
]);

/**
 * Builds the unsigned send (@voxsol/solana/send) on a fresh blockhash. The
 * builder classifies the recipient from the account the server read: a
 * program, a token account, the sender or an address off the curve is
 * `recipient_invalid`.
 */
export async function buildSend(
  chain: ServerChain,
  spec: SendSpec,
  recipientAccount: RawAccount | null,
): Promise<Issue<BuiltTransaction>> {
  const lifetime = await fromChain(() => chain.latestBlockhash());
  const request = { ...spec, recipientAccount, lifetime };
  const built =
    spec.token === 'SOL'
      ? buildSolTransfer(request)
      : await buildTokenTransfer({ ...request, token: spec.token });
  if (built.ok) {
    return {
      ok: true,
      value: { built: built.value, lastValidBlockHeight: lifetime.lastValidBlockHeight },
    };
  }
  const error = RECIPIENT_REFUSALS.has(built.reason) ? 'recipient_invalid' : 'check_refused';
  return { ok: false, body: { error } };
}

/** A built send, simulated and checked by the server, ready to store and hand to the browser. */
export interface SimulatedSend {
  readonly wire: string;
  readonly lastValidBlockHeight: bigint;
  readonly observed: ObservedChange;
  readonly issued: IssuedTransaction;
  readonly facts: SendFactsJson;
}

function refusalBody(reason: RefusalReason, log: ServerLog): SendErrorBody {
  // Always worth a line, and only ever a fixed code: a refusal nobody sees is how sends stay broken.
  log('send.server_check_refused', { reason });
  if (reason === 'simulation_unavailable') return { error: 'chain_unavailable' };
  if (reason === 'simulation_failed' || reason === 'state_changed') {
    return { error: 'simulation_failed' };
  }
  if (reason === 'sol_reserve') return { error: 'sol_reserve' };
  if (RECIPIENT_REFUSALS.has(reason)) return { error: 'recipient_invalid' };
  return { error: 'check_refused' };
}

/** SHA-256 of the exact message bytes, in lowercase hex: what submit accepts the signed transaction by. */
export async function messageHashOf(messageBytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(messageBytes));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function factsOf(spec: SendSpec, deposit: bigint, fee: bigint): SendFactsJson {
  return {
    token: spec.token,
    mint: TOKENS[spec.token].mint,
    amount: spec.amount.toString(),
    recipient: spec.recipient,
    opensAccount: deposit > 0n,
    accountDeposit: deposit.toString(),
    networkFee: fee.toString(),
  };
}

/**
 * Simulates the built send on the server's RPC through the same check the
 * browser runs (checkTransaction), against the spec with the builder's own
 * fee and the app's deposit ceiling, and reads what it does: the deposit
 * for the recipient's new account and the fee. A send's message names no
 * lookup table, so the loader is never asked.
 */
export async function simulateSend(
  chain: ServerChain,
  spec: SendSpec,
  { built, lastValidBlockHeight }: BuiltTransaction,
  log: ServerLog,
): Promise<Issue<SimulatedSend>> {
  const approval: SendApproval = {
    kind: 'send',
    wallet: spec.wallet,
    token: spec.token,
    amount: spec.amount,
    recipient: spec.recipient,
    maxNetworkFee: built.networkFee,
    accountDeposit: spec.token === 'SOL' ? 0n : MAX_RECIPIENT_ACCOUNT_DEPOSIT,
  };
  const noTables = () => Promise.resolve({});
  const checked = await checkTransaction(built.wire, approval, {
    loadLookupTables: noTables,
    rpc: chain.observation,
  });
  if (!checked.ok) return { ok: false, body: refusalBody(checked.reason, log) };
  const { observed, transaction } = checked.value;
  const deposit = observed.deposits.openedForOthers.reduce((sum, each) => sum + each.lamports, 0n);
  const fee = observed.fee.base + observed.fee.priority;
  const messageHash = await messageHashOf(transaction.messageBytes);
  const issued = { messageHash, lastValidBlockHeight, networkFee: fee, accountDeposit: deposit };
  return {
    ok: true,
    value: {
      wire: built.wire,
      lastValidBlockHeight,
      observed,
      issued,
      facts: factsOf(spec, deposit, fee),
    },
  };
}
