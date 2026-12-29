import { TOKEN_SYMBOLS, type TokenSymbol } from '@voxsol/intents/tokens';
import * as z from 'zod';
import { SETTLED_VERDICTS, type SettledVerdict } from '@/features/send/signed-memory';

/**
 * The signatures this browser made for swaps, by proposal, kept in local
 * storage with this page's own copy (as sends' signed-memory.ts): the life
 * bound read at the check, whether the wallet paid the fee (only then can
 * "never landed" be proven), and the first conclusive verdict. While one
 * lacks a "never" verdict no second signature is made for its proposal.
 * Also which proposals were planned here, with their pair and amount: only
 * those may be reviewed after a reload. Signatures are public.
 */
export interface SwapSignedRecord {
  readonly signature: string;
  readonly lifeBound: bigint;
  readonly walletPays: boolean;
  /** The slot the swap was checked at: the browser's search reaches back to it. */
  readonly fromSlot: bigint;
  readonly verdict: SettledVerdict | null;
}

export interface PlannedSwap {
  readonly from: TokenSymbol;
  readonly to: TokenSymbol;
  readonly amount: bigint;
}

export interface SwapMemory {
  readonly remember: (proposalId: string, record: SwapSignedRecord) => void;
  readonly recall: (proposalId: string) => SwapSignedRecord | null;
  readonly markPlanned: (proposalId: string, facts: PlannedSwap) => void;
  readonly plannedHere: (proposalId: string, facts: PlannedSwap) => boolean;
}

const MAX_KEPT = 20;
const SIGNED_KEY = 'voxsol.signed-swaps';
const PLANNED_KEY = 'voxsol.planned-swaps';
const DIGITS = /^(0|[1-9][0-9]{0,19})$/;

const Stored = z.record(
  z.uuid(),
  z.object({
    signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
    lifeBound: z.string().regex(DIGITS),
    walletPays: z.boolean(),
    fromSlot: z.string().regex(DIGITS).default('0'),
    verdict: z.enum(SETTLED_VERDICTS).nullable(),
  }),
);
const Planned = z.record(
  z.uuid(),
  z.object({
    from: z.enum(TOKEN_SYMBOLS),
    to: z.enum(TOKEN_SYMBOLS),
    amount: z.string().regex(DIGITS),
  }),
);

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

function read<T>(storage: Storage, key: string, schema: z.ZodType<T>, empty: T): T {
  try {
    const parsed = schema.safeParse(JSON.parse(storage.getItem(key) ?? 'null'));
    return parsed.success ? parsed.data : empty;
  } catch {
    // Unreadable or blocked: as if nothing were stored; this page's copy still holds.
    return empty;
  }
}

function write(storage: Storage, key: string, value: Record<string, unknown>): boolean {
  const kept = Object.entries(value).slice(-MAX_KEPT);
  try {
    storage.setItem(key, JSON.stringify(Object.fromEntries(kept)));
    return true;
  } catch {
    // Full or blocked: this page's copy still holds; a reload loses it.
    return false;
  }
}

function samePlan(a: PlannedSwap | undefined, b: PlannedSwap): boolean {
  return a !== undefined && a.from === b.from && a.to === b.to && a.amount === b.amount;
}

/** A memory over `storage`, with this page's own copy behind it. */
export function storageSwapMemory(storage: Storage): SwapMemory {
  const signed = new Map<string, SwapSignedRecord>();
  const planned = new Map<string, PlannedSwap>();
  const unplan = (id: string) => {
    planned.delete(id);
    const rest = Object.entries(read(storage, PLANNED_KEY, Planned, {})).filter(
      ([key]) => key !== id,
    );
    if (write(storage, PLANNED_KEY, Object.fromEntries(rest))) return;
    try {
      storage.removeItem(PLANNED_KEY);
    } catch {
      // Blocked storage: a reload reads nothing from it, so no mark survives anyway.
    }
  };
  return {
    remember: (id, record) => {
      signed.set(id, record);
      const stored = {
        ...record,
        lifeBound: record.lifeBound.toString(),
        fromSlot: record.fromSlot.toString(),
      };
      const all = { ...read(storage, SIGNED_KEY, Stored, {}), [id]: stored };
      // A reload must never offer Review for a proposal signed here: no record, no mark.
      if (!write(storage, SIGNED_KEY, all)) unplan(id);
    },
    recall: (id) => {
      const stored = read(storage, SIGNED_KEY, Stored, {})[id];
      if (stored === undefined) return signed.get(id) ?? null;
      return { ...stored, lifeBound: BigInt(stored.lifeBound), fromSlot: BigInt(stored.fromSlot) };
    },
    markPlanned: (id, facts) => {
      planned.set(id, facts);
      const all = {
        ...read(storage, PLANNED_KEY, Planned, {}),
        [id]: { ...facts, amount: facts.amount.toString() },
      };
      write(storage, PLANNED_KEY, all);
    },
    plannedHere: (id, facts) => {
      const stored = read(storage, PLANNED_KEY, Planned, {})[id];
      const fromStorage =
        stored === undefined ? undefined : { ...stored, amount: BigInt(stored.amount) };
      return samePlan(planned.get(id), facts) || samePlan(fromStorage, facts);
    },
  };
}

const NOWHERE: Storage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

/** A memory for this page only, where local storage can't be reached, and for tests. */
export function pageSwapMemory(): SwapMemory {
  return storageSwapMemory(NOWHERE);
}
