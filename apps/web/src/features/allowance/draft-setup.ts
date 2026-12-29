// The allowance a person asked for, checked before planSetup sees it.
// The device key is loaded here: the caller names a wallet, not a key.

import { isAddress, type Address } from '@solana/kit';
import {
  allowanceId,
  planSetup,
  type Discovery,
  type SetupInput,
  type SetupPlan,
} from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import { checkRecipient } from '@voxsol/solana/send';
import * as z from 'zod';
import type { BookEntry } from '@/features/contacts/verify-book';
import { ALLOWANCE_TOKENS } from './constants';
import { createDeviceSigner, loadDeviceSigner } from './device/key';
import type { Persistence } from './device/persistence';
import type { DeviceKeyStore } from './device/store';
import { PASSKEY_COMPUTE } from './gate/constants';
import {
  CAP_PAISE,
  DEVICE_FLOAT_LAMPORTS,
  HEADROOM_BPS,
  sizeAllowance,
  splitEvenly,
  WINDOW_SLOTS,
  type SizedAllowance,
  type SolFeed,
} from './sizing';

const RECIPIENT = [
  'recipient_is_sender',
  'recipient_is_program',
  'recipient_is_token_account',
  'recipient_not_wallet',
] as const;

export const DRAFT_CODES = [
  'value_unknown',
  'scan_failed',
  'allowance_exists',
  'above_ceiling',
  'nothing_funded',
  'no_id',
  'device_unavailable',
  'invalid_input',
  ...RECIPIENT,
] as const;

export type DraftCode = (typeof DRAFT_CODES)[number];

export interface DraftInput {
  readonly userId: string;
  readonly wallet: Address;
  readonly contacts: readonly BookEntry[];
  readonly amounts: { readonly sol: bigint; readonly usdc: bigint; readonly usdt: bigint };
  readonly quote: number;
  readonly sol: SolFeed;
  readonly discovery: Discovery;
  /** One row per `ours` account. A missing row means the holdings were not read. */
  readonly occupancy: readonly { readonly config: Address; readonly hasMoney: boolean }[];
  /**
   * Configs this browser started. Chain roles or money outside this list do not block.
   * `failed` means the record could not be read, and setup refuses.
   */
  readonly started: readonly Address[] | 'failed';
  /** A fresh account read for each chosen contact. Not the book's cached one. */
  readonly recipient: (owner: Address) => Promise<RawAccount | null>;
}

export interface DraftDeps {
  readonly store: DeviceKeyStore;
  readonly persistence: Persistence;
}

export type DraftResult =
  | {
      readonly ok: true;
      readonly plan: SetupPlan;
      readonly n: number;
      readonly id: Uint8Array;
      readonly config: Address;
      readonly input: SetupInput;
      readonly warning: 'may_be_cleared' | null;
    }
  | { readonly ok: false; readonly code: DraftCode };

const Amounts = z.object({
  sol: z.bigint().nonnegative(),
  usdc: z.bigint().nonnegative(),
  usdt: z.bigint().nonnegative(),
});

const Feed = z.object({ price: z.bigint(), conf: z.bigint(), portfolio: z.bigint().positive() });

function shapeOf(raw: DraftInput): DraftCode | null {
  const amounts = Amounts.safeParse(raw.amounts);
  const feed = Feed.safeParse(raw.sol);
  const user = z.string().min(1).safeParse(raw.userId);
  if (!amounts.success || !feed.success || !user.success || !isAddress(raw.wallet)) {
    return 'invalid_input';
  }
  return typeof raw.quote === 'number' ? null : 'invalid_input';
}

function startedHas(started: DraftInput['started'], config: Address): boolean {
  return started !== 'failed' && started.includes(config);
}

function occupied(raw: DraftInput): DraftCode | null {
  const { discovery } = raw;
  if (!discovery.ok || raw.started === 'failed') return 'scan_failed';
  if (discovery.nextAbsent === null) return 'no_id';
  for (const account of discovery.accounts) {
    if (account.kind !== 'ours' || !startedHas(raw.started, account.config)) continue;
    const money = raw.occupancy.find((item) => item.config === account.config);
    if (money === undefined) return 'scan_failed';
    if (account.hasRoles || money.hasMoney) return 'allowance_exists';
  }
  return null;
}

function overCeiling(raw: DraftInput, sized: SizedAllowance): boolean {
  const cap = (symbol: 'SOL' | 'USDC' | 'USDT') =>
    sized.tokens.find((token) => token.symbol === symbol)?.ceiling ?? 0n;
  return (
    raw.amounts.sol > cap('SOL') || raw.amounts.usdc > cap('USDC') || raw.amounts.usdt > cap('USDT')
  );
}

function recipientCode(reason: string): DraftCode {
  return (RECIPIENT as readonly string[]).includes(reason)
    ? (reason as DraftCode)
    : 'invalid_input';
}

async function people(raw: DraftInput): Promise<DraftCode | null> {
  if (raw.contacts.length > 3) return 'invalid_input';
  const seen = new Set<string>();
  for (const contact of raw.contacts) {
    const reused = seen.has(contact.address);
    if (contact.setAside !== null || !isAddress(contact.address) || reused) return 'invalid_input';
    seen.add(contact.address);
    const account = await readRecipient(raw, contact.address);
    if (typeof account === 'string') return account;
    const checked = checkRecipient(raw.wallet, contact.address, account);
    if (!checked.ok) return recipientCode(checked.reason);
  }
  return null;
}

async function readRecipient(
  raw: DraftInput,
  owner: Address,
): Promise<RawAccount | null | DraftCode> {
  try {
    return await raw.recipient(owner);
  } catch {
    return 'scan_failed';
  }
}

function row(symbol: 'USDC' | 'USDT'): { mint: Address; decimals: number } {
  const found = ALLOWANCE_TOKENS.find((item) => item.symbol === symbol);
  if (found === undefined) throw new Error('missing allowance token');
  return found;
}

function funding(raw: DraftInput): SetupInput['funding'] {
  const tokens: SetupInput['funding']['tokens'] = [];
  if (raw.amounts.usdc > 0n) tokens.push({ ...row('USDC'), amount: raw.amounts.usdc });
  if (raw.amounts.usdt > 0n) tokens.push({ ...row('USDT'), amount: raw.amounts.usdt });
  return {
    wrapLamports: raw.amounts.sol,
    tokens,
    deviceFloatLamports: DEVICE_FLOAT_LAMPORTS,
  };
}

function payRole(raw: DraftInput, sized: SizedAllowance): SetupInput['pay'] {
  if (raw.contacts.length === 0) return null;
  const recipients: NonNullable<SetupInput['pay']>['recipients'] = [];
  for (const symbol of ['USDC', 'USDT'] as const) {
    const token = sized.tokens.find((item) => item.symbol === symbol);
    if (token === undefined) throw new Error('missing allowance token');
    const shares = splitEvenly(token.payTotal, raw.contacts.length);
    raw.contacts.forEach((contact, index) => {
      recipients.push({
        owner: contact.address,
        mint: token.mint,
        perWindow: shares[index] ?? 0n,
      });
    });
  }
  return { windowSlots: WINDOW_SLOTS, recipients };
}

function inputOf(
  raw: DraftInput,
  device: Address,
  id: Uint8Array,
  sized: SizedAllowance,
): SetupInput {
  return {
    main: raw.wallet,
    device,
    id,
    mints: sized.tokens.map((token) => token.mint),
    funding: funding(raw),
    trade: {
      windowSlots: WINDOW_SLOTS,
      caps: sized.tokens.map((token) => ({ mint: token.mint, perWindow: token.tradeTotal })),
    },
    pay: payRole(raw, sized),
    budget: {
      capMinor: CAP_PAISE,
      headroomBps: HEADROOM_BPS,
      trade: [...sized.trade],
      pay: [...sized.pay],
    },
    computeBudget: PASSKEY_COMPUTE,
  };
}

async function deviceOf(
  deps: DraftDeps,
  userId: string,
): Promise<
  | { readonly ok: true; readonly address: Address; readonly warning: 'may_be_cleared' | null }
  | { readonly ok: false; readonly code: 'device_unavailable' }
> {
  const loaded = await loadDeviceSigner(deps.store, userId, { persistence: deps.persistence });
  const signer =
    loaded.ok || loaded.problem !== 'absent'
      ? loaded
      : await createDeviceSigner(deps.store, userId, { persistence: deps.persistence });
  if (!signer.ok) return { ok: false, code: 'device_unavailable' };
  const warning = signer.persistence === 'may_be_cleared' ? 'may_be_cleared' : null;
  return { ok: true, address: signer.signer.address, warning };
}

async function finish(
  raw: DraftInput,
  deps: DraftDeps,
  sized: SizedAllowance,
): Promise<DraftResult> {
  const device = await deviceOf(deps, raw.userId);
  if (!device.ok) return device;
  if (!raw.discovery.ok || raw.discovery.nextAbsent === null)
    return { ok: false, code: 'scan_failed' };
  const n = raw.discovery.nextAbsent.n;
  const id = await allowanceId(raw.wallet, n);
  const input = inputOf(raw, device.address, id, sized);
  const planned = await planSetup(input);
  if (!planned.ok) return { ok: false, code: 'invalid_input' };
  return {
    ok: true,
    plan: planned.value,
    n,
    id,
    config: planned.value.accounts.config,
    input,
    warning: device.warning,
  };
}

/** Refuses funding above its ceiling before planSetup is asked to build it. */
export async function draftSetup(raw: DraftInput, deps: DraftDeps): Promise<DraftResult> {
  const shape = shapeOf(raw);
  if (shape !== null) return { ok: false, code: shape };
  const scan = occupied(raw);
  if (scan !== null) return { ok: false, code: scan };
  const sized = sizeAllowance(raw.quote, raw.sol, raw.contacts.length > 0);
  if (!sized.ok) return sized;
  const empty = raw.amounts.sol === 0n && raw.amounts.usdc === 0n && raw.amounts.usdt === 0n;
  if (empty) return { ok: false, code: 'nothing_funded' };
  if (overCeiling(raw, sized.value)) return { ok: false, code: 'above_ceiling' };
  const refused = await people(raw);
  if (refused !== null) return { ok: false, code: refused };
  return finish(raw, deps, sized.value);
}
