import { z } from 'zod';

/** A conclusive reading of this browser's own RPC: the first one settles a send for good. */
export const SETTLED_VERDICTS = ['final', 'landed_failed', 'never'] as const;
export type SettledVerdict = (typeof SETTLED_VERDICTS)[number];

/**
 * The signatures this browser made for sends, by proposal, with the life
 * bound it read at the check and, once its own RPC settled the send, that
 * verdict. A send followed again after a reload can then still be proven
 * to have never landed, and a verdict reached inside the RPC's history
 * window stays settled after the window has passed. A signature only the
 * server names can't be proven unlanded: a hacked server could name one
 * that never existed, and "nothing left your wallet" would then invite a
 * second send. Signatures are public: nothing secret is kept. Local
 * storage, so another tab sees it too; at most MAX_SIGNED records.
 */
export interface SignedRecord {
  readonly signature: string;
  readonly lifeBound: bigint;
  readonly verdict: SettledVerdict | null;
}

export interface SignedMemory {
  readonly remember: (proposalId: string, record: SignedRecord) => void;
  readonly recall: (proposalId: string) => SignedRecord | null;
}

/** Far more than are ever open at once: 3 pending and 1 on its way. */
export const MAX_SIGNED = 20;

const STORAGE_KEY = 'voxsol.signed-sends';

const StoredRecord = z.object({
  signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
  lifeBound: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
  verdict: z.enum(SETTLED_VERDICTS).nullable(),
});

const Stored = z.record(z.uuid(), StoredRecord);

type StoredRecords = z.infer<typeof Stored>;

function storedOf(record: SignedRecord): z.infer<typeof StoredRecord> {
  return { ...record, lifeBound: record.lifeBound.toString() };
}

/** A memory over `storage`; blocked or broken storage remembers nothing, which only means less proof. */
export function storageSignedMemory(storage: Pick<Storage, 'getItem' | 'setItem'>): SignedMemory {
  const read = (): StoredRecords => {
    try {
      const parsed = Stored.safeParse(JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}'));
      return parsed.success ? parsed.data : {};
    } catch {
      // Unreadable or blocked: as if nothing were remembered.
      return {};
    }
  };
  return {
    remember: (proposalId, record) => {
      const kept = Object.entries(read()).filter(([id]) => id !== proposalId);
      const next = [...kept.slice(-(MAX_SIGNED - 1)), [proposalId, storedOf(record)] as const];
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(next)));
      } catch {
        // Full or blocked: this send just can't be proven after a reload.
      }
    },
    recall: (proposalId) => {
      const record = read()[proposalId];
      if (record === undefined) return null;
      return { ...record, lifeBound: BigInt(record.lifeBound) };
    },
  };
}

/** A memory for this page only, where local storage can't be reached, and for tests. */
export function pageSignedMemory(): SignedMemory {
  const records = new Map<string, SignedRecord>();
  return {
    remember: (proposalId, record) => {
      records.set(proposalId, record);
    },
    recall: (proposalId) => records.get(proposalId) ?? null,
  };
}
