import {
  generateKeyPair,
  getAddressDecoder,
  getAddressFromPublicKey,
  signBytes,
  type Address,
} from '@solana/kit';
import { buildSignedMessage, type SignedMessage } from '@voxsol/solana/message';
import { base58Of } from '@/features/signing/wire-fields';
import { contactRecordOf, type StoredContact } from '../contract';

/** A valid address made of one repeated byte: nobody's wallet. */
export const addressOf = (byte: number): Address =>
  getAddressDecoder().decode(new Uint8Array(32).fill(byte));

export const SIGNED_AT = '2026-12-07T10:15:30.000Z';

/** A throwaway Ed25519 key made for the test: never anyone's wallet. */
export async function throwawayWallet() {
  const keys = await generateKeyPair();
  return { keys, address: await getAddressFromPublicKey(keys.publicKey) };
}

export type TestWallet = Awaited<ReturnType<typeof throwawayWallet>>;

/** `message` signed by `signer`, as base58. */
export async function signatureOf(message: SignedMessage, signer: TestWallet): Promise<string> {
  const built = buildSignedMessage(message);
  if (!built.ok) throw new Error(built.problem);
  return base58Of(await signBytes(signer.keys.privateKey, built.value));
}

/** A contact as the server would store it, signed by `signer` for `wallet`. */
export async function storedContact(
  id: string,
  fields: { readonly name: string; readonly address: Address },
  signer: TestWallet,
  wallet: Address = signer.address,
): Promise<StoredContact> {
  const record = contactRecordOf(wallet, { ...fields, signedAt: SIGNED_AT });
  return { id, ...fields, signedAt: SIGNED_AT, signature: await signatureOf(record, signer) };
}
