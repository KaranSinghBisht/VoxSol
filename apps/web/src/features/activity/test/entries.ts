import { getAddressDecoder, getBase58Decoder } from '@solana/kit';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { ActivityEntry } from '../contract';

/** A valid address from one repeated byte: nobody's wallet. */
export const addressOf = (byte: number): string =>
  getAddressDecoder().decode(new Uint8Array(32).fill(byte));

/** A valid signature from one repeated byte. */
export const signatureOf = (byte: number): string =>
  getBase58Decoder().decode(new Uint8Array(64).fill(byte));

/** An address equal to `address` except for one character in the middle. */
export function middleChanged(address: string): string {
  const middle = Math.floor(address.length / 2);
  const swap = address[middle] === 'A' ? 'B' : 'A';
  return `${address.slice(0, middle)}${swap}${address.slice(middle + 1)}`;
}

let next = 1;

/** A receive read from the chain: `amount` base units of `token` from `sender`. */
export function receive(token: TokenSymbol, amount: bigint, sender: string | null): ActivityEntry {
  next += 1;
  return {
    source: 'chain',
    signature: signatureOf(next % 250),
    kind: 'receive',
    status: 'finalized',
    failure: null,
    at: '2026-12-08T10:00:00.000Z',
    legs: [{ direction: 'in', token, amount: amount.toString(), valueThen: null }],
    currency: null,
    feeLamports: null,
    counterparty: sender,
  };
}

/** A send from the ledger, with its stored value in rupees. */
export function send(overrides: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    source: 'ledger',
    signature: signatureOf(251),
    kind: 'send',
    status: 'finalized',
    failure: null,
    at: '2026-12-08T09:00:00.000Z',
    legs: [{ direction: 'out', token: 'USDC', amount: '1500000', valueThen: '138.75' }],
    currency: 'INR',
    feeLamports: '5000',
    counterparty: addressOf(7),
    ...overrides,
  };
}
