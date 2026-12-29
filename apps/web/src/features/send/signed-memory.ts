import { TOKEN_SYMBOLS, type TokenSymbol } from '@voxsol/intents/tokens';
import * as z from 'zod';

/** A conclusive reading of this browser's own RPC: the first one settles a send for good. */
export const SETTLED_VERDICTS = ['final', 'landed_failed', 'never'] as const;
export type SettledVerdict = (typeof SETTLED_VERDICTS)[number];

/**
 * The signatures this browser made for sends, by proposal, with the life
 * bound it read at the check and, once its own RPC settled the send, that
 * verdict. A send followed again after a reload can then still be proven
 * to have never landed, and a verdict reached inside the RPC's history
 * window stays settled after the window has passed. While a signature made
 * here lacks a "never" verdict, no second one is made for its proposal
 * (send-steps.ts, send-resume.ts). A signature only the server names can't
 * be proven unlanded: a hacked server could name one that never existed,
 * and "nothing left your wallet" would then invite a second send.
 * Signatures are public: nothing secret is kept.
 */
export interface SignedRecord {
  readonly signature: string;
  readonly lifeBound: bigint;
  readonly verdict: SettledVerdict | null;
}

/** What a proposal this browser planned sends: kept with the mark, and compared before a Review. */
export interface PlannedFacts {
  readonly token: TokenSymbol;
  /** Base units. */
  readonly amount: bigint;
  readonly recipient: string;
}

/**
 * What this browser did for sends: the signatures it made, and which
 * proposals it planned, with what each sends (only those may be reviewed
 * after a reload, and only while the server lists the same token, amount
 * and recipient; any other is offered for cancelling only). Local storage,
 * so another tab sees it too, with this page's own copy as well, so a page
 * whose storage is blocked or full still keeps to the rules while it
 * lasts. A signature that can't be written to storage takes its
 * proposal's planned mark with it, so a reload never offers Review for a
 * proposal this browser signed. At most MAX_SIGNED of each.
 */
export interface SignedMemory {
  readonly remember: (proposalId: string, record: SignedRecord) => void;
  readonly recall: (proposalId: string) => SignedRecord | null;
  readonly markPlanned: (proposalId: string, facts: PlannedFacts) => void;
  /** True only for a proposal planned here whose facts are exactly `facts`. */
  readonly plannedHere: (proposalId: string, facts: PlannedFacts) => boolean;
}

/** Far more than are ever open at once: 3 pending and 1 on its way. */
export const MAX_SIGNED = 20;

const SIGNED_KEY = 'voxsol.signed-sends';
const PLANNED_KEY = 'voxsol.planned-sends';

const StoredRecord = z.object({
  signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
  lifeBound: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
  verdict: z.enum(SETTLED_VERDICTS).nullable(),
});

const StoredSigned = z.record(z.uuid(), StoredRecord);
const StoredPlanned = z
  .array(
    z.object({
      id: z.uuid(),
      token: z.enum(TOKEN_SYMBOLS),
      amount: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
      recipient: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
    }),
  )
  .max(MAX_SIGNED);
type StoredPlan = z.infer<typeof StoredPlanned>[number];

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** What is stored under `key`, if it parses; otherwise (unreadable, blocked) nothing. */
function readStored<T>(storage: Storage, key: string, schema: z.ZodType<T>, empty: T): T {
  try {
    const parsed = schema.safeParse(JSON.parse(storage.getItem(key) ?? 'null'));
    return parsed.success ? parsed.data : empty;
  } catch {
    // Unreadable or blocked: as if nothing were stored; this page's copy still holds.
    return empty;
  }
}

/** Whether `value` was written under `key`. */
function writeStored(storage: Storage, key: string, value: unknown): boolean {
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Full or blocked: this page's copy still holds; a reload loses it.
    return false;
  }
}

function storedOf(record: SignedRecord): z.infer<typeof StoredRecord> {
  return { ...record, lifeBound: record.lifeBound.toString() };
}

function signedIn(storage: Storage, page: Map<string, SignedRecord>, unplan: (id: string) => void) {
  const read = () => readStored(storage, SIGNED_KEY, StoredSigned, {});
  return {
    remember: (proposalId: string, record: SignedRecord) => {
      page.set(proposalId, record);
      const kept = Object.entries(read()).filter(([id]) => id !== proposalId);
      const next = [...kept.slice(-(MAX_SIGNED - 1)), [proposalId, storedOf(record)] as const];
      // A reload must never offer Review for a proposal signed here: no record, no mark.
      if (!writeStored(storage, SIGNED_KEY, Object.fromEntries(next))) unplan(proposalId);
    },
    recall: (proposalId: string): SignedRecord | null => {
      const stored = read()[proposalId];
      if (stored === undefined) return page.get(proposalId) ?? null;
      return { ...stored, lifeBound: BigInt(stored.lifeBound) };
    },
  };
}

function planOf(proposalId: string, facts: PlannedFacts): StoredPlan {
  return { id: proposalId, ...facts, amount: facts.amount.toString() };
}

function samePlan(plan: StoredPlan | undefined, facts: PlannedFacts): boolean {
  if (plan === undefined) return false;
  return (
    plan.token === facts.token &&
    plan.amount === facts.amount.toString() &&
    plan.recipient === facts.recipient
  );
}

/** Drops a planned mark from storage; if even that write fails, every mark goes. */
function dropPlanned(storage: Storage, stored: readonly StoredPlan[], proposalId: string): void {
  const kept = stored.filter((plan) => plan.id !== proposalId);
  if (writeStored(storage, PLANNED_KEY, kept)) return;
  try {
    storage.removeItem(PLANNED_KEY);
  } catch {
    // Blocked storage: a reload reads nothing from it, so no mark survives anyway.
  }
}

function plannedIn(storage: Storage, page: Map<string, StoredPlan>) {
  const read = () => readStored(storage, PLANNED_KEY, StoredPlanned, []);
  return {
    markPlanned: (proposalId: string, facts: PlannedFacts) => {
      const plan = planOf(proposalId, facts);
      page.set(proposalId, plan);
      const kept = read().filter((each) => each.id !== proposalId);
      writeStored(storage, PLANNED_KEY, [...kept.slice(-(MAX_SIGNED - 1)), plan]);
    },
    plannedHere: (proposalId: string, facts: PlannedFacts) =>
      samePlan(page.get(proposalId), facts) ||
      samePlan(
        read().find((plan) => plan.id === proposalId),
        facts,
      ),
    unplan: (proposalId: string) => {
      page.delete(proposalId);
      dropPlanned(storage, read(), proposalId);
    },
  };
}

/** A memory over `storage`, with this page's own copy behind it. */
export function storageSignedMemory(storage: Storage): SignedMemory {
  const planned = plannedIn(storage, new Map());
  const { markPlanned, plannedHere } = planned;
  return { ...signedIn(storage, new Map(), planned.unplan), markPlanned, plannedHere };
}

/** Storage that holds nothing: this page's copy alone. */
const NOWHERE: Storage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

/** A memory for this page only, where local storage can't be reached, and for tests. */
export function pageSignedMemory(): SignedMemory {
  return storageSignedMemory(NOWHERE);
}
