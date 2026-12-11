import type { Address } from '@solana/kit';
import type { BookEntry } from '@/features/contacts/verify-book';
import type { BookForMatch } from '../book-match';
import type { InboxBody, InboxRequestBody } from '../inbox-schema';
import type { AskFields } from '../review-link';

export const RAVI = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' as Address;
export const OTHER = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' as Address;
export const ID = '00000000-0000-4000-8000-000000000001';
export const ID_2 = '00000000-0000-4000-8000-000000000002';
export const USER = 'did:privy:user';

const TIMES = {
  createdAt: '2026-12-11T12:00:00.000Z',
  expiresAt: '2026-12-11T12:10:00.000Z',
};

export function swapRequest(over: Partial<InboxRequestBody> = {}): InboxRequestBody {
  return {
    id: ID,
    kind: 'swap',
    from: 'USDC',
    to: 'SOL',
    token: null,
    amount: '10',
    unit: 'token',
    contactId: null,
    contactName: null,
    contactAddress: null,
    clientName: 'Claude',
    secondsLeft: 480,
    ...TIMES,
    ...over,
  };
}

export function sendRequest(over: Partial<InboxRequestBody> = {}): InboxRequestBody {
  return {
    id: ID,
    kind: 'send',
    from: null,
    to: null,
    token: 'USDC',
    amount: '10',
    unit: 'token',
    contactId: ID_2,
    contactName: 'Ravi',
    contactAddress: RAVI,
    clientName: 'Claude',
    secondsLeft: 480,
    ...TIMES,
    createdAt: '2026-12-11T12:01:00.000Z',
    ...over,
  };
}

export function inbox(
  requests: readonly InboxRequestBody[],
  paused: InboxBody['paused'] = null,
): InboxBody {
  return { paused, canAsk: true, requests: [...requests] };
}

export function entry(
  name: string,
  address: Address,
  setAside: BookEntry['setAside'] = null,
): BookEntry {
  return { name, address, setAside };
}

export function book(entries: readonly BookEntry[]): BookForMatch {
  return { state: 'verified', book: { status: 'usable', entries } };
}

export const SEND_FIELDS = {
  kind: 'send',
  contactName: 'Ravi',
  contactAddress: RAVI,
  token: 'USDC',
  amount: '10',
  unit: 'token',
} as const satisfies AskFields;

export const SWAP_FIELDS = {
  kind: 'swap',
  from: 'USDC',
  to: 'SOL',
  amount: '10',
  unit: 'token',
} as const satisfies AskFields;
