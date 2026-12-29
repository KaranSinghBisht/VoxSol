import 'server-only';
import { isSignature } from '@solana/kit';
import * as z from 'zod';
import { SERVER_SCAN_IDS } from '@/features/allowance/server/own-allowances';
import { MAX_CURSOR_LENGTH } from '../contract';

/**
 * Where a listing stands in each of its sources, handed to the browser as
 * an opaque string and back. It names positions only, never an address:
 * the wallet always comes from the user's record, so a cursor can't point
 * the server at anyone else's history. A changed cursor can only move the
 * listing within the user's own.
 */

/** The user's newest AI allowances, whose own history is read: a list each. */
export const ALLOWANCE_SOURCES = ['allowance1', 'allowance2', 'allowance3'] as const;
/** The chain lists read for a user: the wallet, its USDC and USDT token accounts, and those allowances. */
export const CHAIN_SOURCES = ['wallet', 'USDC', 'USDT', ...ALLOWANCE_SOURCES] as const;
export type ChainSource = (typeof CHAIN_SOURCES)[number];

/** A value for each list. */
export function eachSource<T>(value: (source: ChainSource) => T): Record<ChainSource, T> {
  return {
    wallet: value('wallet'),
    USDC: value('USDC'),
    USDT: value('USDT'),
    allowance1: value('allowance1'),
    allowance2: value('allowance2'),
    allowance3: value('allowance3'),
  };
}

/** A position in one source: not begun, after this item, or finished. */
export type ChainPosition = 'start' | 'end' | { readonly after: string };
export type ChainPositions = Readonly<Record<ChainSource, ChainPosition>>;
export type LedgerPosition = 'start' | 'end' | { readonly createdAt: string; readonly id: string };

/**
 * The chain's part: positions, or why it isn't read for the rest of this
 * listing (`unavailable`: it didn't answer; `cut`: too much in one block).
 */
export type ChainCursor = 'unavailable' | 'cut' | ChainPositions;

export interface ListingCursor {
  readonly ledger: LedgerPosition;
  readonly chain: ChainCursor;
  /**
   * The user's AI allowances by number, newest first; the first of them are
   * the `allowance` lists. Looked up once, on the first page, and kept, so a
   * list is the same account on every page. Null until then, and for a
   * listing whose lookup failed.
   */
  readonly allowances: readonly number[] | null;
}

export const FIRST_PAGE: ListingCursor = {
  ledger: 'start',
  chain: eachSource(() => 'start'),
  allowances: null,
};

const Signature = z.string().refine((value) => isSignature(value));
const Chain = z.union([z.literal(['start', 'end']), z.strictObject({ after: Signature })]);
/** A list this cursor's server didn't have yet: nothing to read from it. */
const NewerChain = Chain.default('end');
const Ledger = z.union([
  z.literal(['start', 'end']),
  z.strictObject({ createdAt: z.iso.datetime({ offset: false }), id: z.uuid() }),
]);
const Wire = z.strictObject({
  v: z.literal(1),
  ledger: Ledger,
  chain: z.union([
    z.literal(['unavailable', 'cut']),
    z.strictObject({
      wallet: Chain,
      USDC: Chain,
      USDT: Chain,
      allowance1: NewerChain,
      allowance2: NewerChain,
      allowance3: NewerChain,
    }),
  ]),
  allowances: z.array(z.int().min(0).max(255)).max(SERVER_SCAN_IDS).nullable().default([]),
});

/** The cursor as text for the query string: base64url of its JSON. */
export function encodeCursor(cursor: ListingCursor): string {
  return Buffer.from(JSON.stringify({ v: 1, ...cursor }), 'utf8').toString('base64url');
}

/** The cursor a query names, or null when it isn't one in this server's shape. */
export function decodeCursor(text: string): ListingCursor | null {
  if (text.length > MAX_CURSOR_LENGTH) return null;
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const parsed = Wire.safeParse(json);
  if (!parsed.success) return null;
  const { ledger, chain, allowances } = parsed.data;
  return { ledger, chain, allowances };
}

/** Whether the chain is still being read in this listing. */
export function chainPositions(cursor: ListingCursor): ChainPositions | null {
  return typeof cursor.chain === 'string' ? null : cursor.chain;
}

/** Whether nothing is left to list in any source. */
export function isFinished(cursor: ListingCursor): boolean {
  if (cursor.ledger !== 'end') return false;
  const chain = chainPositions(cursor);
  return chain === null || CHAIN_SOURCES.every((source) => chain[source] === 'end');
}
