import {
  getPublicKeyFromAddress,
  signatureBytes,
  verifySignature,
  type Address,
} from '@solana/kit';
import { unwrapText, wrapText } from './envelope';
import { messageOf, textOf, type MessageKind, type SignedMessage } from './layout';

/** Why a message can't be built, read or trusted. A fixed list, so the app can translate each. */
export const MESSAGE_PROBLEMS = [
  /** A field breaks its rule: a bad address, a name with a line break, a time that isn't ISO. */
  'invalid_field',
  /** Not a version 1 off-chain message with one signer and exactly the lines of one kind. */
  'malformed',
  /** A well-formed message of another kind than the one expected. */
  'wrong_kind',
  /** A well-formed message for another wallet than the one expected. */
  'wrong_wallet',
  /** The signature is not the expected wallet's Ed25519 signature over these exact bytes. */
  'signature_invalid',
] as const;

export type MessageProblem = (typeof MESSAGE_PROBLEMS)[number];

export type MessageResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: MessageProblem };

function fails<T>(problem: MessageProblem): MessageResult<T> {
  return { ok: false, problem };
}

/**
 * The exact bytes the wallet signs for `message`: its text in an off-chain
 * message envelope with the wallet as the one signer. The same fields always
 * give the same bytes, so the server rebuilds them from the fields it stores.
 */
export function buildSignedMessage(message: SignedMessage): MessageResult<Uint8Array> {
  const text = textOf(message);
  if (text === null) return fails('invalid_field');
  return { ok: true, value: wrapText(message.wallet, text) };
}

/**
 * The message in `bytes`, or `malformed`. Strict: one signer, who is the
 * message's own wallet, and exactly the lines of one kind.
 */
export function parseSignedMessage(bytes: Uint8Array): MessageResult<SignedMessage> {
  const envelope = unwrapText(bytes);
  if (envelope === null) return fails('malformed');
  const message = messageOf(envelope.text);
  if (message?.wallet !== envelope.signer) return fails('malformed');
  return { ok: true, value: message };
}

async function signatureIsValid(
  wallet: Address,
  bytes: Uint8Array,
  signature: Uint8Array,
): Promise<boolean> {
  try {
    const key = await getPublicKeyFromAddress(wallet);
    return await verifySignature(key, signatureBytes(signature), bytes);
  } catch {
    // Not 64 bytes, not a key, or no Ed25519 in WebCrypto: not a valid signature.
    return false;
  }
}

export interface ExpectedSigner {
  readonly kind: MessageKind;
  /** The wallet of the signed-in session, never one a server named. */
  readonly wallet: Address;
}

/**
 * Whether `signature` is `expected.wallet`'s signature over `bytes`, and
 * `bytes` hold a message of `expected.kind` for that wallet. Checks run in
 * that order: the bytes must parse, be of the right kind and name the right
 * wallet before the signature is checked at all. Ed25519 through WebCrypto,
 * in browsers and Node 22.
 */
export async function verifySignedMessage(
  bytes: Uint8Array,
  signature: Uint8Array,
  expected: ExpectedSigner,
): Promise<MessageResult<SignedMessage>> {
  const parsed = parseSignedMessage(bytes);
  if (!parsed.ok) return parsed;
  if (parsed.value.kind !== expected.kind) return fails('wrong_kind');
  if (parsed.value.wallet !== expected.wallet) return fails('wrong_wallet');
  const valid = await signatureIsValid(expected.wallet, bytes, signature);
  return valid ? parsed : fails('signature_invalid');
}
