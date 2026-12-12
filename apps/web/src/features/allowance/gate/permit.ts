import {
  getBase58Decoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  verifySignature,
  type Address,
} from '@solana/kit';
import { copyBytes, sameBytes } from './bytes';
import { SEND_WITHIN_MS, SIGN_PERMIT_WITHIN_MS, type AllowanceOperation } from './constants';
import type { PermitSummary } from './summary';

/** A permit names what was approved. It does not carry the bytes. */
export interface AllowancePermit {
  readonly summary: PermitSummary;
}

interface PermitRecord {
  readonly wire: Uint8Array;
  readonly messageBytes: Uint8Array;
  readonly operation: AllowanceOperation;
  readonly signer: Address;
  readonly config: Address;
  /** The pre-simulation slot. Null for an exit, which does not read the pin. */
  readonly chainSlot: bigint | null;
  /** The gate's own clock. Nobody who uses a permit gets to bring another. */
  readonly now: () => number;
  readonly mintedAtMs: number;
  readonly lastValidBlockHeight: bigint;
  consumed: boolean;
  spent: boolean;
}

const permits = new WeakMap<AllowancePermit, PermitRecord>();

export interface IssueInput {
  readonly summary: PermitSummary;
  readonly wire: Uint8Array;
  readonly messageBytes: Uint8Array;
  readonly operation: AllowanceOperation;
  readonly signer: Address;
  readonly config: Address;
  readonly now: () => number;
  readonly mintedAtMs: number;
  readonly lastValidBlockHeight: bigint;
  /** The slot the accounts were read at. Setup sets it. An exit leaves it out. */
  readonly chainSlot?: bigint;
}

/** A typed array is skipped: freezing one that holds anything throws. The copy is what protects it. */
function freezeDeep(value: unknown): void {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return;
  if (Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const item of Object.values(value as Record<string, unknown>)) freezeDeep(item);
}

function copyFrozen<T>(value: T): T {
  const copy = structuredClone(value);
  freezeDeep(copy);
  return copy;
}

function freezeSummary(summary: PermitSummary): PermitSummary {
  return Object.freeze({
    ...summary,
    observed: copyFrozen(summary.observed),
    leftBehind: copyFrozen(summary.leftBehind),
    stuck: copyFrozen(summary.stuck),
    spend: summary.spend === undefined ? undefined : copyFrozen(summary.spend),
    removedRoleIds: Object.freeze([...summary.removedRoleIds]),
    remainingRoleIds: Object.freeze([...summary.remainingRoleIds]),
  });
}

/** Only the gate mints a permit, and only after every check has passed. */
export function issuePermit(input: IssueInput): AllowancePermit {
  const permit: AllowancePermit = Object.freeze({ summary: freezeSummary(input.summary) });
  permits.set(permit, {
    wire: copyBytes(input.wire),
    messageBytes: copyBytes(input.messageBytes),
    operation: input.operation,
    signer: input.signer,
    config: input.config,
    now: input.now,
    mintedAtMs: input.mintedAtMs,
    lastValidBlockHeight: input.lastValidBlockHeight,
    chainSlot: input.chainSlot ?? null,
    consumed: false,
    spent: false,
  });
  return permit;
}

/** Whether this gate minted the permit, for this wallet, and nobody has taken it yet. */
export function permitIsFor(permit: AllowancePermit, liveSigner: Address): boolean {
  const record = permits.get(permit);
  return record !== undefined && !record.consumed && record.signer === liveSigner;
}

/**
 * Takes a permit to be signed: true only for one this gate minted, for this
 * signer, still young by the gate's clock. One that is too old, or for
 * another wallet, is left untaken, so a switched account does not burn it.
 */
export function consumePermit(permit: AllowancePermit, liveSigner: Address): boolean {
  const record = permits.get(permit);
  if (record === undefined || !permitIsFor(permit, liveSigner)) return false;
  if (record.now() > record.mintedAtMs + SIGN_PERMIT_WITHIN_MS) return false;
  record.consumed = true;
  return true;
}

/** The unsigned bytes, and only after a successful consume. A copy, so the caller cannot edit the record. */
export function unsignedWire(permit: AllowancePermit): Uint8Array | null {
  const record = permits.get(permit);
  if (record === undefined || !record.consumed) return null;
  return copyBytes(record.wire);
}

export function permitKnown(permit: AllowancePermit): boolean {
  return permits.has(permit);
}

function otherSignature(
  signatures: Readonly<Record<string, Uint8Array | null>>,
  signer: Address,
): boolean {
  for (const [address, signature] of Object.entries(signatures)) {
    if (address === signer || signature === null) continue;
    if (signature.some((byte) => byte !== 0)) return true;
  }
  return false;
}

export interface SignedRead {
  readonly signature: string;
}

/**
 * The signed bytes are the permit's message, the session's signature is the
 * only one that was empty, and that signature verifies. A browser that
 * cannot verify it is treated as a mismatch.
 */
export async function readSignedPermit(
  permit: AllowancePermit,
  signed: Uint8Array,
): Promise<SignedRead | null> {
  const record = permits.get(permit);
  if (record === undefined) return null;
  try {
    const transaction = getTransactionDecoder().decode(signed);
    const messageBytes = Uint8Array.from(transaction.messageBytes);
    if (!sameBytes(messageBytes, record.messageBytes)) return null;
    const slots = transaction.signatures as unknown as Readonly<Record<string, Uint8Array | null>>;
    if (otherSignature(slots, record.signer)) return null;
    const signature = transaction.signatures[record.signer];
    if (signature === null || signature === undefined || !signature.some((byte) => byte !== 0)) {
      return null;
    }
    const key = await getPublicKeyFromAddress(record.signer);
    if (!(await verifySignature(key, signature, messageBytes))) return null;
    return { signature: getBase58Decoder().decode(signature) };
  } catch {
    return null;
  }
}

export interface BroadcastRecord {
  readonly operation: AllowanceOperation;
  readonly config: Address;
  readonly atMs: number;
  readonly lastValidBlockHeight: bigint;
}

/**
 * Marks the permit spent: a second submit cannot send it again, and is told
 * the first did (`already_sent`). One signed too long ago is `stale`, and is
 * not marked. withinMs is SEND_WITHIN_MS, or less when a claim still has to
 * finish before these bytes go out.
 */
export function takeForBroadcast(
  permit: AllowancePermit,
  withinMs: number = SEND_WITHIN_MS,
): BroadcastRecord | 'stale' | 'already_sent' | 'not_checked' {
  const record = permits.get(permit);
  if (record === undefined) return 'not_checked';
  if (record.spent) return 'already_sent';
  const atMs = record.now();
  if (atMs > record.mintedAtMs + withinMs) return 'stale';
  record.spent = true;
  return {
    operation: record.operation,
    config: record.config,
    atMs,
    lastValidBlockHeight: record.lastValidBlockHeight,
  };
}

/** The slot the setup permit was read at, or null when this permit has none. */
export function permitChainSlot(permit: AllowancePermit): bigint | null {
  return permits.get(permit)?.chainSlot ?? null;
}
