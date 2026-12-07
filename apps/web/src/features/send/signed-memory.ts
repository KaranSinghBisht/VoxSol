import { z } from 'zod';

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

/**
 * What this browser did for sends: the signatures it made, and which
 * proposals it planned (only those may be reviewed after a reload; one the
 * server lists that this browser never planned is offered for cancelling
 * only). Local storage, so another tab sees it too, with this page's own
 * copy as well, so a page whose storage is blocked or full still keeps to
 * the rules while it lasts. At most MAX_SIGNED of each.
 */
export interface SignedMemory {
  readonly remember: (proposalId: string, record: SignedRecord) => void;
  readonly recall: (proposalId: string) => SignedRecord | null;
  readonly markPlanned: (proposalId: string) => void;
  readonly plannedHere: (proposalId: string) => boolean;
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
const StoredPlanned = z.array(z.uuid()).max(MAX_SIGNED);

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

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

function writeStored(storage: Storage, key: string, value: unknown): void {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked: this page's copy still holds; a reload loses it.
  }
}

function storedOf(record: SignedRecord): z.infer<typeof StoredRecord> {
  return { ...record, lifeBound: record.lifeBound.toString() };
}

function signedIn(storage: Storage, page: Map<string, SignedRecord>) {
  const read = () => readStored(storage, SIGNED_KEY, StoredSigned, {});
  return {
    remember: (proposalId: string, record: SignedRecord) => {
      page.set(proposalId, record);
      const kept = Object.entries(read()).filter(([id]) => id !== proposalId);
      const next = [...kept.slice(-(MAX_SIGNED - 1)), [proposalId, storedOf(record)] as const];
      writeStored(storage, SIGNED_KEY, Object.fromEntries(next));
    },
    recall: (proposalId: string): SignedRecord | null => {
      const stored = read()[proposalId];
      if (stored === undefined) return page.get(proposalId) ?? null;
      return { ...stored, lifeBound: BigInt(stored.lifeBound) };
    },
  };
}

function plannedIn(storage: Storage, page: Set<string>) {
  const read = () => readStored(storage, PLANNED_KEY, StoredPlanned, []);
  return {
    markPlanned: (proposalId: string) => {
      page.add(proposalId);
      const kept = read().filter((id) => id !== proposalId);
      writeStored(storage, PLANNED_KEY, [...kept.slice(-(MAX_SIGNED - 1)), proposalId]);
    },
    plannedHere: (proposalId: string) => page.has(proposalId) || read().includes(proposalId),
  };
}

/** A memory over `storage`, with this page's own copy behind it. */
export function storageSignedMemory(storage: Storage): SignedMemory {
  return { ...signedIn(storage, new Map()), ...plannedIn(storage, new Set()) };
}

/** Storage that holds nothing: this page's copy alone. */
const NOWHERE: Storage = { getItem: () => null, setItem: () => undefined };

/** A memory for this page only, where local storage can't be reached, and for tests. */
export function pageSignedMemory(): SignedMemory {
  return storageSignedMemory(NOWHERE);
}
