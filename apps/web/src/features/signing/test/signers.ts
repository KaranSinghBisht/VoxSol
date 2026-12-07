import { getAddressDecoder, signBytes, type Address } from '@solana/kit';
import type { AddressBookChange } from '@voxsol/solana/message';
import { vi } from 'vitest';
import type { SigningDeps, WalletSigner } from '../sign-steps';
import { signLikePrivy, throwawayWallet } from './checked-send';

/** 32 bytes of 7: a valid address that is nobody's. */
export const FRIEND = getAddressDecoder().decode(new Uint8Array(32).fill(7));

export type Wallet = Awaited<ReturnType<typeof throwawayWallet>>;

/** Adding Mummy as a book's first change, for `wallet`. */
export function contactFor(wallet: Address): AddressBookChange {
  return {
    kind: 'address_book_change',
    wallet,
    action: 'add',
    name: 'Mummy',
    address: FRIEND,
    change: 1,
    bookAfter: '8ec5c3154202827a532eca1c780697592b193ab82d048dee251f9dd9243beaa9',
    signedAt: '2026-12-07T10:15:30.000Z',
  };
}

/** A clock that moves 10 ms each time it is read. */
export function steppingClock() {
  let time = 0;
  return () => (time += 10);
}

/** A signer over a real key that does what Privy's embedded wallet does, and records the order. */
export function honestSigner(wallet: Wallet, overrides: Partial<WalletSigner> = {}) {
  const steps: string[] = [];
  const signer: WalletSigner = {
    wallet: wallet.address,
    mfaEnrolled: true,
    cancelMfa: vi.fn(),
    promptMfa: vi.fn(() => {
      steps.push('mfa');
      return Promise.resolve();
    }),
    signMessage: vi.fn(async (bytes: Uint8Array) => {
      steps.push('sign');
      return Uint8Array.from(await signBytes(wallet.keys.privateKey, bytes));
    }),
    signTransaction: vi.fn((bytes: Uint8Array) => {
      steps.push('sign');
      return signLikePrivy(bytes, wallet.keys, wallet.address);
    }),
    ...overrides,
  };
  return { signer, steps };
}

export function depsWith(signer: WalletSigner | null, supported = true): SigningDeps {
  return { signer, supported, now: steppingClock() };
}
