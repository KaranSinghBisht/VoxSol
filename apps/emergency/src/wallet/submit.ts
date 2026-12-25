import { getBase58Decoder, getBase64Decoder } from '@solana/kit';
import {
  SolanaSignAndSendTransaction,
  SolanaSignTransaction,
} from '@solana/wallet-standard-features';
import { decodeTransaction } from '@voxsol/solana/decode';
import { sameBytes } from '../bytes';
import { fail, pass, type Check } from '../codes';
import type { Compiled } from '../tx/compile';
import type { SessionAccount } from './session';

const MAINNET = 'solana:mainnet';

/** A person who refuses in the wallet: the injected-wallet code, and the wallet standard's own. */
const REFUSED_IN_WALLET: ReadonlySet<unknown> = new Set([4001, 4001000]);

/** `signature` is there when the wallet signed and nobody can say yet whether it was sent. */
export type Submitted =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly code: string; readonly signature?: string };

export interface SubmitInput {
  readonly session: SessionAccount;
  readonly compiled: Compiled;
  readonly send: (wire: string) => Promise<string | null>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Array.isArray widens elements to any. This guard keeps them unknown. */
function isList(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function feature(session: SessionAccount, name: string): Record<string, unknown> | null {
  const features = isRecord(session.wallet.features) ? session.wallet.features : null;
  if (features === null) return null;
  const value = features[name];
  return isRecord(value) ? value : null;
}

function signatureText(bytes: Uint8Array): string | null {
  if (bytes.length !== 64) return null;
  return getBase58Decoder().decode(bytes);
}

/**
 * The wallet signs the bytes that were checked. signAndSend is used when the
 * wallet offers it. Otherwise the page checks the signed message against the
 * checked one and broadcasts that transaction itself.
 */
export async function submitTransaction(input: SubmitInput): Promise<Submitted> {
  const sent = await signAndSend(input);
  if (sent !== 'unsupported') return sent;
  return signThenSend(input);
}

async function signAndSend(input: SubmitInput): Promise<Check<string> | 'unsupported'> {
  const method = feature(input.session, SolanaSignAndSendTransaction);
  const call = method === null ? null : method['signAndSendTransaction'];
  if (typeof call !== 'function') return 'unsupported';
  try {
    const result: unknown = await call.call(method, {
      account: input.session.account,
      transaction: input.compiled.bytes,
      chain: MAINNET,
      options: { skipPreflight: true },
    });
    return signatureFrom(result);
  } catch (error) {
    return fail(refusedByPerson(error) ? 'wallet_rejected' : 'wallet_unsure');
  }
}

/** Any other error may come after the wallet signed and sent, so it is not a refusal. */
function refusedByPerson(error: unknown): boolean {
  return isRecord(error) && REFUSED_IN_WALLET.has(error['code']);
}

function signatureFrom(result: unknown): Check<string> {
  if (!isList(result)) return fail('wallet_unsure');
  const first = result[0];
  if (!isRecord(first) || !(first['signature'] instanceof Uint8Array)) return fail('wallet_unsure');
  const text = signatureText(first['signature']);
  return text === null ? fail('wallet_unsure') : pass(text);
}

async function signThenSend(input: SubmitInput): Promise<Submitted> {
  const signed = await signOnly(input);
  if (!signed.ok) return signed;
  const wire = getBase64Decoder().decode(signed.value);
  const decoded = await decodeTransaction(wire, () => Promise.resolve({}));
  if (!decoded.ok || !sameBytes(decoded.value.messageBytes, input.compiled.messageBytes)) {
    return fail('message_changed');
  }
  const signer = decoded.value.signers[0];
  if (signer === undefined || signer.address !== input.session.address || !signer.signed) {
    return fail('message_changed');
  }
  const first = leadingSignature(signed.value);
  const signature = first === null ? null : signatureText(first);
  if (signature === null) return fail('message_changed');
  const reported = await input.send(wire);
  // It is signed and has left this page. No answer is not proof that it did not land.
  if (reported !== signature) return { ok: false, code: 'maybe_sent', signature };
  return pass(signature);
}

/** A one-signature transaction starts with a compact count of 1, then 64 bytes. */
function leadingSignature(bytes: Uint8Array): Uint8Array | null {
  if (bytes[0] !== 1 || bytes.length < 65) return null;
  return bytes.slice(1, 65);
}

async function signOnly(input: SubmitInput): Promise<Check<Uint8Array>> {
  const method = feature(input.session, SolanaSignTransaction);
  const call = method === null ? null : method['signTransaction'];
  if (typeof call !== 'function') return fail('wallet_unsupported');
  try {
    const result: unknown = await call.call(method, {
      account: input.session.account,
      transaction: input.compiled.bytes,
      chain: MAINNET,
    });
    if (!isList(result)) return fail('wallet_rejected');
    const first = result[0];
    if (!isRecord(first) || !(first['signedTransaction'] instanceof Uint8Array)) {
      return fail('wallet_rejected');
    }
    return pass(first['signedTransaction']);
  } catch {
    return fail('wallet_rejected');
  }
}
