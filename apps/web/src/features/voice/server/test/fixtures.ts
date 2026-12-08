import { createHash } from 'node:crypto';
import { getBase58Decoder } from '@solana/kit';
import { applyContactChange, verifiedContactChange, type Db, type User } from '@voxsol/db';
import { TOKENS } from '@voxsol/intents/tokens';
import { vi } from 'vitest';
import { newPrivyUserId } from '@/server/test/support/route-requests';
import { addressOf, onboardedUser, throwawayWallet } from '@/server/test/support/test-wallet';
import { bytesToBase64 } from '../../base64';
import type { WirePreview } from '../../wire-preview';
import { encodeWav } from '../../wav';
import type { ProviderResult, SpeechProvider } from '../sarvam-client';

/** Not a real key: the shape the config accepts. */
export const TEST_KEY = 'test-sarvam-key-not-real-0000';
export const MOM = addressOf(51);
export const MP3 = new Uint8Array([0xff, 0xfb, 0x90, 0x44, 0, 0, 0, 0]);

/** A valid-looking signature made from a label: nobody's. */
function signatureOf(label: string): string {
  const first = createHash('sha256').update(`a:${label}`).digest();
  const second = createHash('sha256').update(`b:${label}`).digest();
  return getBase58Decoder().decode(new Uint8Array([...first, ...second]));
}

/** A WAV of `seconds` of silence, in base64 as the browser sends it. */
export function recording(seconds: number): string {
  return bytesToBase64(encodeWav(new Int16Array(Math.round(seconds * 16_000))));
}

/** An onboarded user with these contacts saved in the address book, in order: Mom by default. */
export async function userWithContacts(
  db: Db,
  contacts: readonly { readonly name: string; readonly address: string }[] = [
    { name: 'Mom', address: MOM },
  ],
): Promise<{ privyUserId: string; user: User }> {
  const wallet = await throwawayWallet();
  const privyUserId = newPrivyUserId();
  const user = await onboardedUser(db, privyUserId, wallet.address);
  for (const [index, contact] of contacts.entries()) {
    await applyContactChange(
      db,
      user.id,
      verifiedContactChange({
        changeNumber: index + 1,
        action: 'add',
        name: contact.name,
        address: contact.address,
        bookHash: 'ab'.repeat(32),
        signer: wallet.address,
        signature: signatureOf(`book:${user.id}:${String(index)}`),
        signedAt: new Date(),
      }),
    );
  }
  return { privyUserId, user };
}

/** An onboarded user with Mom saved in the address book. */
export function userWithMom(db: Db): Promise<{ privyUserId: string; user: User }> {
  return userWithContacts(db);
}

/** A send of 1.5 USDC to Mom, as the screen's preview holds it. */
export function previewToMom(name = 'Mom', address: string = MOM): WirePreview {
  return {
    movements: [
      {
        direction: 'out',
        mint: TOKENS.USDC.mint,
        baseUnits: '1500000',
        value: { amount: 135, currency: 'INR' },
        counterparty: { kind: 'contact', name, address },
      },
    ],
    networkFee: { lamports: '5000', value: { amount: 0.08, currency: 'INR' } },
  };
}

/** A provider whose two calls answer as told, and count how often they were made. */
export function fakeProvider(
  transcript: ProviderResult<string> = { ok: true, value: 'Mom ko 5 USDC bhejo' },
  speech: ProviderResult<Uint8Array> = { ok: true, value: MP3 },
) {
  const transcribe = vi.fn<SpeechProvider['transcribe']>(() => Promise.resolve(transcript));
  const speak = vi.fn<SpeechProvider['speak']>(() => Promise.resolve(speech));
  return { transcribe, speak };
}
