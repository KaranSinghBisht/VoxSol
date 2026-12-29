import { getBase58Encoder, isAddress, type Address } from '@solana/kit';
import type { AccountRef, DecodedInstruction } from '@voxsol/solana/decode';
import * as z from 'zod';
import type { SolMove, TokenMove } from './landed';

const MAX_KEYS = 256;
const u64 = z.bigint().nonnegative();
const key = z.string().refine((value): value is Address => isAddress(value));
const index = z.bigint().nonnegative().max(BigInt(MAX_KEYS));

const TokenRow = z
  .object({
    accountIndex: index,
    mint: key,
    owner: key.optional(),
    uiTokenAmount: z.object({ amount: z.string().regex(/^(0|[1-9][0-9]{0,19})$/) }),
  })
  .transform((row) => ({
    accountIndex: Number(row.accountIndex),
    mint: row.mint,
    owner: row.owner ?? null,
    amount: BigInt(row.uiTokenAmount.amount),
  }));

const Header = z.object({
  numRequiredSignatures: index,
  numReadonlySignedAccounts: index,
  numReadonlyUnsignedAccounts: index,
});

const Instruction = z.object({
  programIdIndex: index,
  accounts: z.array(index).max(64),
  data: z.string().max(2000),
});

const Message = z.object({
  accountKeys: z.array(key).min(1).max(MAX_KEYS),
  header: Header,
  instructions: z.array(Instruction).max(64),
});

const Meta = z.object({
  err: z.unknown(),
  preBalances: z.array(u64).max(MAX_KEYS),
  postBalances: z.array(u64).max(MAX_KEYS),
  preTokenBalances: z.array(TokenRow).max(MAX_KEYS).nullable().optional(),
  postTokenBalances: z.array(TokenRow).max(MAX_KEYS).nullable().optional(),
  loadedAddresses: z
    .object({ writable: z.array(key).max(MAX_KEYS), readonly: z.array(key).max(MAX_KEYS) })
    .optional(),
});

const blockTime = z
  .union([z.number().int(), z.bigint(), z.null()])
  .optional()
  .transform((value): number | null => {
    if (typeof value === 'bigint') return Number(value);
    return value ?? null;
  });

const Raw = z.object({
  version: z.union([z.literal('legacy'), z.literal(0n), z.literal(1n)]).optional(),
  blockTime,
  meta: Meta,
  transaction: z.object({ message: Message }),
});

type RawTx = z.output<typeof Raw>;
type HeaderOut = z.output<typeof Header>;

export interface ParsedClaim {
  readonly version: 'legacy' | 0 | 1;
  readonly failed: boolean;
  readonly accounts: readonly Address[];
  readonly instructions: readonly DecodedInstruction[];
  readonly tokens: readonly TokenMove[];
  readonly sol: readonly SolMove[];
  readonly blockTime: number | null;
}

function versionOf(raw: RawTx): 'legacy' | 0 | 1 {
  if (raw.version === 1n) return 1;
  if (raw.version === 0n) return 0;
  return 'legacy';
}

function flags(
  at: number,
  staticCount: number,
  header: HeaderOut,
  loadedWritable: number,
): { signer: boolean; writable: boolean } {
  const signers = Number(header.numRequiredSignatures);
  const readonlySigned = Number(header.numReadonlySignedAccounts);
  const readonlyUnsigned = Number(header.numReadonlyUnsignedAccounts);
  if (at >= staticCount) {
    return { signer: false, writable: at - staticCount < loadedWritable };
  }
  const writable =
    at < signers - readonlySigned || (at >= signers && at < staticCount - readonlyUnsigned);
  return { signer: at < signers, writable };
}

function accountsOf(raw: RawTx): Address[] | null {
  const loaded = raw.meta.loadedAddresses;
  const accounts = [
    ...raw.transaction.message.accountKeys,
    ...(loaded?.writable ?? []),
    ...(loaded?.readonly ?? []),
  ];
  const balances = raw.meta.preBalances.length === accounts.length;
  const posts = raw.meta.postBalances.length === accounts.length;
  return balances && posts && accounts.length <= MAX_KEYS ? accounts : null;
}

function instructionOf(
  row: z.output<typeof Instruction>,
  accounts: readonly Address[],
  header: HeaderOut,
  staticCount: number,
  loadedWritable: number,
): DecodedInstruction | null {
  const program = accounts[Number(row.programIdIndex)];
  if (program === undefined) return null;
  let data: Uint8Array;
  try {
    data = Uint8Array.from(getBase58Encoder().encode(row.data));
  } catch {
    return null;
  }
  const refs: AccountRef[] = [];
  for (const slot of row.accounts) {
    const at = Number(slot);
    const found = accounts[at];
    if (found === undefined) return null;
    const flag = flags(at, staticCount, header, loadedWritable);
    refs.push({ address: found, signer: flag.signer, writable: flag.writable });
  }
  return { programAddress: program, accounts: refs, data };
}

function instructionsOf(raw: RawTx, accounts: readonly Address[]): DecodedInstruction[] | null {
  const header = raw.transaction.message.header;
  const staticCount = raw.transaction.message.accountKeys.length;
  const loadedWritable = raw.meta.loadedAddresses?.writable.length ?? 0;
  const list: DecodedInstruction[] = [];
  for (const row of raw.transaction.message.instructions) {
    const ix = instructionOf(row, accounts, header, staticCount, loadedWritable);
    if (ix === null) return null;
    list.push(ix);
  }
  return list;
}

function add(map: Map<string, bigint>, keyName: string, delta: bigint): void {
  map.set(keyName, (map.get(keyName) ?? 0n) + delta);
}

function tokenMoves(raw: RawTx, accounts: readonly Address[]): TokenMove[] {
  const byOwner = new Map<string, bigint>();
  const mintOf = new Map<string, Address>();
  const apply = (rows: RawTx['meta']['preTokenBalances'], sign: bigint) => {
    for (const row of rows ?? []) {
      if (row.owner === null || accounts[row.accountIndex] === undefined) continue;
      const id = `${row.owner}:${row.mint}`;
      add(byOwner, id, sign * row.amount);
      mintOf.set(id, row.mint);
    }
  };
  apply(raw.meta.preTokenBalances, -1n);
  apply(raw.meta.postTokenBalances, 1n);
  const moves: TokenMove[] = [];
  for (const [id, delta] of byOwner) {
    if (delta === 0n) continue;
    const owner = id.slice(0, id.indexOf(':')) as Address;
    const mint = mintOf.get(id);
    if (mint !== undefined) moves.push({ owner, mint, delta });
  }
  return moves;
}

function solMoves(raw: RawTx, accounts: readonly Address[]): SolMove[] {
  return accounts.flatMap((account, at) => {
    const delta = (raw.meta.postBalances[at] ?? 0n) - (raw.meta.preBalances[at] ?? 0n);
    return delta === 0n ? [] : [{ account, delta }];
  });
}

/**
 * A getTransaction JSON body, already parsed with bigint indexes, for versions
 * legacy, 0 and 1. Version 1 is read here. It is not treated as another version.
 * Anything that does not fit is null. This does not call the network.
 */
export function parseClaimedTransaction(value: unknown): ParsedClaim | null {
  const raw = Raw.safeParse(value);
  if (!raw.success) return null;
  const accounts = accountsOf(raw.data);
  if (accounts === null) return null;
  const instructions = instructionsOf(raw.data, accounts);
  if (instructions === null) return null;
  return {
    version: versionOf(raw.data),
    failed: raw.data.meta.err !== null && raw.data.meta.err !== undefined,
    accounts,
    instructions,
    tokens: tokenMoves(raw.data, accounts),
    sol: solMoves(raw.data, accounts),
    blockTime: raw.data.blockTime,
  };
}
