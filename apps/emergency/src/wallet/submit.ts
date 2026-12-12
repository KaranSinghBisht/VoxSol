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
export async function submitTransaction(input: SubmitInput): Promise<Check<string>> {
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
  } catch {
    return fail('wallet_rejected');
  }
}

function signatureFrom(result: unknown): Check<string> {
  if (!isList(result)) return fail('wallet_rejected');
  const first = result[0];
  if (!isRecord(first) || !(first['signature'] instanceof Uint8Array))
    return fail('wallet_rejected');
  const text = signatureText(first['signature']);
  return text === null ? fail('wallet_rejected') : pass(text);
}

async function signThenSend(input: SubmitInput): Promise<Check<string>> {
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
  const reported = await input.send(wire);
  if (reported === null) return fail('chain_unavailable');
  const first = leadingSignature(signed.value);
  if (first === null || signatureText(first) !== reported) return fail('chain_unavailable');
  return pass(reported);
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
