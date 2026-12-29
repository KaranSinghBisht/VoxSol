import type { Address } from '@solana/kit';
import * as z from 'zod';

/** The newest address book change this device has seen for one wallet. */
export interface SeenChange {
  readonly change: number;
  readonly bookAfter: string;
}

/**
 * What this device remembers about each wallet's address book, so a
 * server can't serve it an older book than it has already seen. Injected,
 * so tests use a map.
 */
export interface BookMemory {
  read(wallet: Address): SeenChange | null;
  write(wallet: Address, seen: SeenChange): void;
}

const Seen = z.object({
  change: z.number().int().min(1),
  bookAfter: z.string().regex(/^[0-9a-f]{64}$/),
});

const KEY_PREFIX = 'voxsol:address-book:';

/**
 * The memory in this browser's local storage, keyed by wallet address. A
 * value that doesn't read back counts as nothing seen: this device then
 * trusts the highest number the server shows it, as a new device does.
 * Storage that refuses a write (private browsing, a full disk) leaves the
 * memory as it was.
 */
export function localBookMemory(storage: Pick<Storage, 'getItem' | 'setItem'>): BookMemory {
  return {
    read(wallet) {
      const raw = storage.getItem(KEY_PREFIX + wallet);
      if (raw === null) return null;
      try {
        const parsed = Seen.safeParse(JSON.parse(raw));
        return parsed.success ? parsed.data : null;
      } catch {
        // Not JSON: nothing remembered.
        return null;
      }
    },
    write(wallet, seen) {
      try {
        storage.setItem(KEY_PREFIX + wallet, JSON.stringify(seen));
      } catch {
        // Storage refused: the memory stays as it was.
      }
    },
  };
}

/** Remembers `seen` unless this device already saw a newer change. */
export function rememberNewest(memory: BookMemory, wallet: Address, seen: SeenChange): void {
  const known = memory.read(wallet);
  if (known === null || seen.change > known.change) memory.write(wallet, seen);
}
